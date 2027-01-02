// The short report (experimental): the range a person asks about, the texts somebody wrote into the vault
// (`ALL/ROADMAP/kurzberichte/`) and the hub's figures (`/api/tasks/brief`). Times are milliseconds since 1970.

export const PRESETS = ['1h', '2h', '4h', '8h', '12h', '16h', '24h', 'week', 'month'] as const;
export type Preset = (typeof PRESETS)[number];
export type Range = { preset: Preset } | { from: number; to: number };

const HOUR = 3_600_000;
/** The longest range the hub answers. */
export const MAX_SPAN = 32 * 24 * HOUR;

export const hoursOf = (preset: Preset): number => (preset === 'week' ? 7 * 24 : preset === 'month' ? 30 * 24 : Number.parseInt(preset, 10));

/** The span a range stands for at `now`, in whole seconds. */
export function span(range: Range, now: number): { from: number; to: number } {
  const [from, to] = 'preset' in range ? [now - hoursOf(range.preset) * HOUR, now] : [range.from, range.to];
  return { from: Math.floor(from / 1000) * 1000, to: Math.ceil(to / 1000) * 1000 };
}

/** May this span be asked for: in order and not longer than the hub answers. */
export const spanOk = (from: number, to: number): boolean => Number.isFinite(from) && Number.isFinite(to) && from < to && to - from <= MAX_SPAN;

export function parseRange(text: string | null): Range {
  if (text !== null && (PRESETS as readonly string[]).includes(text)) return { preset: text as Preset };
  const parts = /^(\d{1,15})-(\d{1,15})$/.exec(text ?? '');
  if (parts) {
    const [from, to] = [Number(parts[1]), Number(parts[2])];
    if (spanOk(from, to)) return { from, to };
  }
  return { preset: '8h' };
}

export const serializeRange = (range: Range): string => ('preset' in range ? range.preset : `${range.from}-${range.to}`);

export interface ReportFile {
  name: string;
  text: string;
}

/** One hour (or other stretch) somebody wrote about. */
export interface Stretch {
  from: number;
  to: number;
  figures: Record<string, number>;
  text: string;
}

export interface Summary {
  kind: 'day' | 'week' | 'month';
  /** The first day it speaks of, `YYYY-MM-DD`, or the name's week or month. */
  label: string;
  from: number;
  to: number;
  figures: Record<string, number>;
  text: string;
}

const OFFSET = /^([+-])(\d\d):?(\d\d)$/;
const offsetOf = (text: string): number | null => {
  const m = OFFSET.exec(text);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * HOUR + Number(m[3]) * 60_000) : null;
};

/** The offset a file without `tz:` is read in: the one of this device. */
const localOffset = (day: number): number => -new Date(day).getTimezoneOffset() * 60_000;

/** `Zahlen: a=1 b=2` as figures; a word that is no `key=number` is left out. */
function figuresOf(line: string): Record<string, number> {
  const figures: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const word of line.split(/\s+/)) {
    const m = /^([a-z_]{1,40})=(\d{1,12})$/.exec(word);
    if (m) figures[m[1] as string] = Number(m[2]);
  }
  return figures;
}

/** The body of a section: its `Zahlen:` line apart from the text. */
function body(lines: string[]): { figures: Record<string, number>; text: string } {
  const at = lines.findIndex((line) => line.trim() !== '');
  const first = at < 0 ? '' : (lines[at] as string).trim();
  if (!first.startsWith('Zahlen:')) return { figures: figuresOf(''), text: lines.join('\n').trim() };
  return { figures: figuresOf(first.slice('Zahlen:'.length)), text: lines.slice(at + 1).join('\n').trim() };
}

/** The `## ` sections of a file, with the lines before the first one. */
function sections(text: string): { head: string[]; parts: { title: string; lines: string[] }[] } {
  const head: string[] = [];
  const parts: { title: string; lines: string[] }[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('## ')) parts.push({ title: line.slice(3).trim(), lines: [] });
    else (parts.at(-1)?.lines ?? head).push(line);
  }
  return { head, parts };
}

const HOURS = /^(\d{1,2}):(\d\d) bis (\d{1,2}):(\d\d)(?:\s+\(?([+-]\d\d:?\d\d)\)?)?$/;

/** The stretches and summaries of the report files; what is in another form is left out. */
export function readReports(files: readonly ReportFile[]): { stretches: Stretch[]; summaries: Summary[] } {
  const stretches: Stretch[] = [];
  const summaries: Summary[] = [];
  for (const file of files) {
    const { head, parts } = sections(file.text);
    const tz = head.map((line) => /^tz:\s*(\S+)\s*$/.exec(line)?.[1]).find((v) => v !== undefined);
    const day = /^(\d{4})-(\d\d)-(\d\d)\.md$/.exec(file.name);
    const week = /^Woche-(\d{4})-W(\d\d)\.md$/.exec(file.name);
    const month = /^Monat-(\d{4})-(\d\d)\.md$/.exec(file.name);
    const utc = day
      ? Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
      : week
        ? mondayOfWeek(Number(week[1]), Number(week[2]))
        : month
          ? Date.UTC(Number(month[1]), Number(month[2]) - 1, 1)
          : null;
    if (utc === null) continue;
    const offset = (tz === undefined ? null : offsetOf(tz)) ?? localOffset(utc);
    if (!day) {
      const to = week ? utc + 7 * 24 * HOUR : Date.UTC(Number(month?.[1]), Number(month?.[2]), 1);
      const whole = body([...head.filter((l) => !l.startsWith('# ') && !l.startsWith('tz:')), ...file.text.split(/\r?\n/).filter((_, i) => i >= head.length)]);
      summaries.push({ kind: week ? 'week' : 'month', label: file.name.slice(0, -3), from: utc - offset, to: to - offset, ...whole });
      continue;
    }
    for (const part of parts) {
      if (part.title === 'Tag') {
        summaries.push({ kind: 'day', label: file.name.slice(0, -3), from: utc - offset, to: utc + 24 * HOUR - offset, ...body(part.lines) });
        continue;
      }
      const m = HOURS.exec(part.title);
      if (!m) continue;
      const own = (m[5] === undefined ? null : offsetOf(m[5])) ?? offset;
      const at = (h: string, min: string): number => utc + Number(h) * HOUR + Number(min) * 60_000 - own;
      const from = at(m[1] as string, m[2] as string);
      let to = at(m[3] as string, m[4] as string);
      // Over midnight: it belongs to the file of its start.
      if (to <= from) to += 24 * HOUR;
      stretches.push({ from, to, ...body(part.lines) });
    }
  }
  return { stretches, summaries };
}

/** The Monday (UTC midnight) of ISO week `week` of `year`: week 1 holds the 4th of January. */
function mondayOfWeek(year: number, week: number): number {
  const fourth = Date.UTC(year, 0, 4);
  const back = (new Date(fourth).getUTCDay() + 6) % 7;
  return fourth - back * 24 * HOUR + (week - 1) * 7 * 24 * HOUR;
}

export type InRange = Stretch & { partial: boolean };

/** The stretches that fall into the span, newest first; `partial` says that only a part of one does. */
export function stretchesIn(stretches: readonly Stretch[], from: number, to: number): InRange[] {
  return stretches
    .filter((s) => s.from < to && s.to > from)
    .map((s) => ({ ...s, partial: s.from < from || s.to > to }))
    .toSorted((a, b) => b.from - a.from);
}

/**
 * The summaries on top of a span of a day or more: days for up to two days, weeks for up to ten, months beyond; only
 * those whose time the span overlaps.
 */
export function summariesIn(summaries: readonly Summary[], from: number, to: number): Summary[] {
  const length = to - from;
  if (length < 24 * HOUR) return [];
  const kind = length <= 48 * HOUR ? 'day' : length <= 10 * 24 * HOUR ? 'week' : 'month';
  return summaries.filter((s) => s.kind === kind && s.from < to && s.to > from && s.text !== '').toSorted((a, b) => b.from - a.from);
}

/** Figures of the texts that count events: they add up over the stretches. */
export const ADDED = ['ci_green', 'ci_red', 'releases', 'decisions'] as const;
/** Figures of the texts that describe a state: the newest one counts. */
export const LATEST = ['chats_sonnet', 'chats_opus', 'agents', 'waiting'] as const;
export type TextFigure = (typeof ADDED)[number] | (typeof LATEST)[number];

/** What only the texts can say, from the stretches of a span (newest first). A key nobody wrote is not there. */
export function textFigures(inRange: readonly Stretch[]): [TextFigure, number][] {
  const out: [TextFigure, number][] = [];
  for (const key of ADDED) {
    const said = inRange.filter((s) => s.figures[key] !== undefined);
    if (said.length) out.push([key, said.reduce((sum, s) => sum + (s.figures[key] as number), 0)]);
  }
  for (const key of LATEST) {
    const newest = inRange.find((s) => s.figures[key] !== undefined);
    if (newest) out.push([key, newest.figures[key] as number]);
  }
  return out;
}

/** Figures of the texts that the hub measures itself where it has checkouts; the web variant has only the texts. */
export const COUNTED = ['commits', 'feat', 'fix', 'perf', 'docs', 'done'] as const;
export type CountedFigure = (typeof COUNTED)[number];

/** The counts the texts of a span add up to (a stretch that only partly falls into it counts whole). */
export function textCounts(inRange: readonly Stretch[]): [CountedFigure, number][] {
  return COUNTED.flatMap((key): [CountedFigure, number][] => {
    const said = inRange.filter((s) => s.figures[key] !== undefined);
    return said.length ? [[key, said.reduce((sum, s) => sum + (s.figures[key] as number), 0)]] : [];
  });
}

export const KINDS = ['feat', 'fix', 'perf', 'docs', 'other'] as const;
export type Kind = (typeof KINDS)[number];

export interface BriefRepo {
  id: string;
  name: string;
  counts: Record<Kind, number>;
  titles: { at: number; kind: 'feat' | 'fix' | 'perf'; text: string }[];
}

export interface Brief {
  repos: BriefRepo[];
  /** Repos of the tiles that could not be read. */
  failed: number;
  /** Task files new and finished in the span, from the vault's log; null when that could not be read. */
  tasks: { new: number; done: number } | null;
  files: ReportFile[];
  /** Version tags of the span, newest first; only of repos whose headlines are shown. Null: the hub tells none. */
  releases: { id: string; repo: string; tag: string; at: number }[] | null;
  /** Repos whose tags could not be read. */
  releasesUnread: number;
  /** Tags of rolling builds moved in the span. */
  rolling: { id: string; repo: string; tag: string; at: number }[];
  /** Other addresses with commits in the span, not counted, and those the person said are theirs. */
  others: { address: string; commits: number }[];
  mine: string[];
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0);
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The hub's answer; null for anything that is not one. */
export function readBrief(doc: unknown): Brief | null {
  const d = record(doc);
  if (d.kind !== 'hub.brief') return null;
  const repos = list(d.repos).map((entry): BriefRepo => {
    const r = record(entry);
    const counts = record(r.counts);
    return {
      id: String(r.id),
      name: String(r.name),
      counts: { feat: count(counts.feat), fix: count(counts.fix), perf: count(counts.perf), docs: count(counts.docs), other: count(counts.other) },
      titles: list(r.titles).flatMap((entry) => {
        const t = record(entry);
        return (t.kind === 'feat' || t.kind === 'fix' || t.kind === 'perf') && typeof t.text === 'string'
          ? [{ at: count(t.at) * 1000, kind: t.kind, text: t.text }]
          : [];
      }),
    };
  });
  const tasks = d.tasks === null || d.tasks === undefined ? null : record(d.tasks);
  const files = list(d.files).flatMap((entry) => {
    const f = record(entry);
    return typeof f.name === 'string' && typeof f.text === 'string' ? [{ name: f.name, text: f.text }] : [];
  });
  const tagged = (value: unknown) =>
    list(value).flatMap((entry) => {
      const r = record(entry);
      return typeof r.repo === 'string' && typeof r.tag === 'string' ? [{ id: String(r.id), repo: r.repo, tag: r.tag, at: count(r.at) * 1000 }] : [];
    });
  const releases = Array.isArray(d.releases) ? tagged(d.releases) : null;
  const others = list(d.others).flatMap((entry) => {
    const o = record(entry);
    return typeof o.address === 'string' ? [{ address: o.address, commits: count(o.commits) }] : [];
  });
  const mine = list(d.mine).filter((address): address is string => typeof address === 'string');
  return { repos, failed: count(d.failed), tasks: tasks && { new: count(tasks.new), done: count(tasks.done) }, files, releases, releasesUnread: count(d.releases_unread), rolling: tagged(d.rolling), others, mine };
}

export const commitsOf = (repo: BriefRepo): number => KINDS.reduce((sum, kind) => sum + repo.counts[kind], 0);

export const totals = (repos: readonly BriefRepo[]): Record<Kind, number> =>
  Object.fromEntries(KINDS.map((kind) => [kind, repos.reduce((sum, r) => sum + r.counts[kind], 0)])) as Record<Kind, number>;

/** `YYYY-MM-DDTHH:MM` in the time of this device, for a `datetime-local` input. */
export function localInput(at: number): string {
  const d = new Date(at - new Date(at).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

/** One machine of the span; `name` null: what names no machine. */
export interface BriefMachine {
  name: string | null;
  finished: number;
  claims: { id: string; title: string; by: string }[];
}

/** The machines of `tasks.machines` with something to say, the one without a name last; null for anything else. */
export function briefMachines(doc: unknown): { total: number; machines: BriefMachine[] } | null {
  const d = record(doc);
  if (d.kind !== 'tasks.machines') return null;
  const one = (entry: unknown, named: boolean): BriefMachine => {
    const m = record(entry);
    return {
      name: named && typeof m.name === 'string' ? m.name : null,
      finished: count(m.finished),
      claims: list(m.claims).map((entry) => {
        const c = record(entry);
        return { id: String(c.id), title: typeof c.title === 'string' ? c.title : String(c.id), by: String(c.by) };
      }),
    };
  };
  const machines = [...list(d.machines).map((m) => one(m, true)), one(d.unknown, false)];
  return { total: count(d.total), machines: machines.filter((m) => m.finished > 0 || m.claims.length > 0) };
}

export interface BriefDecision {
  id: string;
  title: string;
  by: string;
  at: number;
}

/** The decisions of `tasks.decisions` made in the span, newest first; null for anything else. */
export function briefDecisions(doc: unknown, from: number, to: number): BriefDecision[] | null {
  const d = record(doc);
  if (d.kind !== 'tasks.decisions') return null;
  return list(d.items)
    .map((entry) => {
      const i = record(entry);
      return { id: String(i.id), title: String(i.title), by: String(i.by), at: Date.parse(String(i.decided)) };
    })
    .filter((i) => i.at >= from && i.at <= to)
    .toSorted((a, b) => b.at - a.at);
}

/** The window of days that holds `from`, as `tasks.decisions` reads it: counted back from `now`. */
export const sinceDays = (from: number, now: number): string => `${Math.min(9999, Math.max(1, Math.ceil((now - from) / (24 * HOUR)) + 1))}d`;
