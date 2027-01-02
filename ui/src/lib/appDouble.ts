// The app with everything around it replaced, for the tests: a hub that answers from memory (`FakeHub`), storages
// that are maps, a clock that stands still. `make` builds an `App` on them; the tests of the state (app.test.ts) and
// the tests that mount a component in a DOM (`*.dom.test.ts`) share it, so both test the app as it is, not a copy.

import type { Cloud, CloudChange, CloudEntry } from './cloud';
import type { CopyPayload } from 'appkit-ui/copy';
import type { SumsQuery } from './areaSums';
import type { EngineVars } from './engineVars';
import type { LinkPlace, OpenedLink, Reading, Viewer } from './reading';
import { sameLogin, type AccountSettings, type MailAccount } from './mailAccount';
import type { CalendarOrder, CalendarsState, ForeignRead } from './foreignCalendars';
import { CALENDARS, type TimeCalendar, type TimeExportOrder, type TimeExportState } from './timeExport';
import type { TimeFeedOrder, TimeFeedState } from './timeFeed';
import type { HubControl } from './hubControl';
import type { VaultMarker } from './marker';
import type { IntentAnswer } from './intent';
import { ApiError, type ActivityQuery, type AgentCodeState, type AgentFiles, type AssetAnswer, type CodePlacesAnswer, type ReportFileAnswer, type BoardRequest, type BoardSaved, type ChecklistQuery, type ContactsExportQuery, type DocmapPlaces, type FinishedQuery, type Hub, type HubArea, type OpsRequest, type PromoteAcross, type PromoteTargets, type SetupInfo, type SetupStep, type VaultList } from './api';
import { App, type Env } from './app.svelte';
import type { CachedList, ListStore } from './cache';
import type {
  Activity,
  ActivityRow,
  ChecklistDocument,
  ChecklistEntry,
  Checklists,
  ContactDocument,
  ContactsExport,
  ContactEntry,
  Contacts, ReportDocument, ReportEntry, ReportNamedByDocument, Reports, RuleDocument, DonePreview, Groupings, MeetingDocument, MeetingEntry, MeetingParse, Meetings, Next, Result, Snapshot, TaskDocument, TaskEntry, TimeEntries, TimeEntryItem, TimeByPath, TimeGap, TimeStats, TimeTypes, TimeStatsPeriod, TimeSum, View, Views } from './contract';
import { task } from './fixtures';
import { HubPrefs } from './hubPrefs';
import type { PrintSheet } from './export';
import type { RemindersMail } from './reminders';
import { localToday } from './remind';
import type { RepoStatus } from './repoStatus';
import type { VaultSync } from './vaultSync';
import { FALLBACK_BOOK } from './timeTypes';

/** The reads of the tab "Lernpläne" over all paths, by the name of their route. */
export type LearnReadName = 'learn_next' | 'learn_notes' | 'learn_evidence' | 'learn_questions' | 'learn_history' | 'competences';

/** One row of `tasks.activity` for the tests: a day (or the days `start`..`end`), created and finished. */
export function activityRow(start: string, created: number, finished: number, end = start): ActivityRow {
  return {
    start,
    end,
    created,
    finished,
    balance: finished - created,
    ...(created > 0 ? { ratio: Math.round((finished / created) * 100) / 100 } : {}),
    effort_days_done: 0,
    done_without_effort: finished,
    effort_days_new: 0,
    new_without_effort: created,
    lead_days: { count: 0, missing: finished },
  };
}

/**
 * A `tasks.activity` for the tests, by day: one row per day of the window (`since`..`until`, default the 3 days up to
 * 2026-01-03), one task created and none finished each day unless `rows` says otherwise.
 */
export function activityOf(query: ActivityQuery, rows?: ActivityRow[]): Activity {
  const since = query.since ?? '2026-01-01';
  const until = query.until ?? '2026-01-03';
  const days: ActivityRow[] = [];
  if (!rows) {
    for (let t = Date.parse(`${since}T00:00:00Z`); t <= Date.parse(`${until}T00:00:00Z`); t += 86_400_000) {
      days.push(activityRow(new Date(t).toISOString().slice(0, 10), 1, 0));
    }
  }
  const all = rows ?? days;
  const created = all.reduce((n, r) => n + r.created, 0);
  const finished = all.reduce((n, r) => n + r.finished, 0);
  return {
    schema: 1,
    kind: 'tasks.activity',
    generated_at: '2026-01-03T00:00:00Z',
    vault: 'v',
    engine: { name: 'tasks.nvim', version: '0' },
    digest: 'sha256:00000000000000aa',
    since,
    until,
    by: query.by ?? 'day',
    ...(query.area !== undefined ? { area: query.area } : {}),
    rows: all,
    total: activityRow(since, created, finished, until),
    undated: 0,
    incomplete: [],
  } as unknown as Activity;
}

export function snapshot(tasks: TaskEntry[], rev = 'rev:1'): Snapshot {
  return {
    kind: 'tasks.snapshot',
    vault: { id: 'v' },
    rev,
    digest: rev,
    tasks,
    counts: { listed: tasks.length, unlisted: 0, by_status: {} },
  } as unknown as Snapshot;
}

export class FakeHub {
  /** The first start: what `setup` answers, what the steps leave, and what was asked. */
  setupInfo: SetupInfo = { problem: 'no_vault', install: 'install', pickProgram: true, program: 'nvim.exe' };
  setupNext: SetupStep = { chosen: true, problem: 'nvim_not_found' };
  setupRefusal: ApiError | null = null;
  setupCalls: string[] = [];
  setup = async (): Promise<SetupInfo> => {
    this.setupCalls.push('setup');
    return this.setupInfo;
  };
  setupVault = async (area: string | null): Promise<SetupStep> => {
    this.setupCalls.push(area === null ? 'vault' : `vault ${area}`);
    if (this.setupRefusal) throw this.setupRefusal;
    return this.setupNext;
  };
  setupExample = async (): Promise<SetupStep> => {
    this.setupCalls.push('example');
    if (this.setupRefusal) throw this.setupRefusal;
    return this.setupNext;
  };
  /** What the picker of GitHub asked, and what the hub answers by route. */
  githubCalls: [route: string, body: object][] = [];
  githubAnswers: Record<string, unknown> = {
    github_account: { login: 'me', repos: [{ name: 'me/notes', private: true, description: null, pushed_at: null }], more: false },
    github_choose: { job: 'j1' },
    github_job: { state: 'done' },
    github_stop: { ok: true },
  };
  github = async (route: string, body: object): Promise<unknown> => {
    this.githubCalls.push([route, body]);
    return this.githubAnswers[route];
  };
  setupNvim = async (): Promise<SetupStep> => {
    this.setupCalls.push('nvim');
    if (this.setupRefusal) throw this.setupRefusal;
    return this.setupNext;
  };
  installProgram = async (autostart: boolean, shortcut: boolean): Promise<void> => {
    this.setupCalls.push(`install autostart=${autostart} shortcut=${shortcut}`);
    if (this.setupRefusal) throw this.setupRefusal;
  };
  declineInstall = async (): Promise<void> => {
    this.setupCalls.push('decline');
  };
  /** The other vaults with their areas (`promote_targets`); null: none (one vault, the web variant). */
  promoteTargetsDoc: PromoteTargets | null = null;
  promoteTargetsAsked = 0;
  /** The reads of `promote_targets` that fail, one each, before the next answers. */
  promoteTargetsFailures = 0;
  /** Held reads: each waits for its own `release`, then answers `promoteTargetsDoc` as it was when it was asked. */
  promoteTargetsHeld: { release: () => void }[] | null = null;
  promoteTargets = async (): Promise<PromoteTargets | null> => {
    this.promoteTargetsAsked += 1;
    const doc = this.promoteTargetsDoc;
    if (this.promoteTargetsHeld) {
      const { promise, resolve } = Promise.withResolvers<void>();
      this.promoteTargetsHeld.push({ release: resolve });
      await promise;
    }
    if (this.promoteTargetsFailures > 0) {
      this.promoteTargetsFailures -= 1;
      throw new Error('the hub cannot be reached');
    }
    return doc;
  };
  /** An entry made a task of another vault: what was asked, and what the hub answers (an `ApiError` is thrown). */
  promoteAcrossCalls: { id: string; if_match: string; vault: string; area: string }[] = [];
  promoteAcrossAnswer: PromoteAcross | ApiError = { done: true, task: 'tools/made-task', moved: 0, vault: 'tools' };
  promoteAcross = async (request: { id: string; if_match: string; vault: string; area: string }): Promise<PromoteAcross> => {
    this.promoteAcrossCalls.push(request);
    if (this.promoteAcrossAnswer instanceof ApiError) throw this.promoteAcrossAnswer;
    return this.promoteAcrossAnswer;
  };
  /** Another folder asked for again (web variant): who was asked, and what the browser answers. */
  promoteAllowCalls: string[] = [];
  promoteAllowAnswer: 'granted' | 'prompt' | 'denied' | 'gone' = 'granted';
  promoteAllow = async (vault: string): Promise<'granted' | 'prompt' | 'denied' | 'gone'> => {
    this.promoteAllowCalls.push(vault);
    return this.promoteAllowAnswer;
  };
  autostartOn: boolean | null = false;
  autostart = async (): Promise<boolean | null> => this.autostartOn;
  setAutostart = async (on: boolean): Promise<boolean | null> => {
    if (this.autostartRefused) throw new Error('no');
    this.autostartOn = on;
    return on;
  };
  autostartRefused = false;
  keepRunningOn: boolean | null = false;
  keepRunning = async (): Promise<boolean | null> => this.keepRunningOn;
  setKeepRunning = async (on: boolean): Promise<boolean | null> => {
    if (this.keepRunningRefused) throw new Error('no');
    this.keepRunningOn = on;
    return on;
  };
  keepRunningRefused = false;
  /** The variables the engine gets (`engine_vars`); null: the hub has no list. A name `FAILS` is refused as the hub would. */
  readingDoc: Reading | null = { folders: [], viewer: 'system', viewers: ['system'], max: 16 };
  readingSaved: { folders: string[]; viewer: Viewer }[] = [];
  /** What `setReading` and `openLink` are refused with. */
  readingRefusal: Error | null = null;
  linksOpened: LinkPlace[] = [];
  /** Holds the answer of `openLink` back until it is settled (a viewer that is starting). */
  holdLink: Promise<void> | null = null;
  linkAnswer: OpenedLink = { instead: false, page: null, at_page: false };
  /** What `reading` fails with. */
  readingError: Error | null = null;
  reading = async (): Promise<Reading | null> => {
    if (this.readingError) throw this.readingError;
    return this.readingDoc;
  };
  setReading = async (folders: string[], viewer: Viewer): Promise<Reading> => {
    if (this.readingRefusal) throw this.readingRefusal;
    this.readingSaved.push({ folders: [...folders], viewer });
    this.readingDoc = { ...this.readingDoc!, folders: folders.map((path) => ({ path, there: true })), viewer };
    return this.readingDoc;
  };
  openLink = async (place: LinkPlace): Promise<OpenedLink> => {
    if (this.readingRefusal) throw this.readingRefusal;
    this.linksOpened.push(place);
    if (this.holdLink) await this.holdLink;
    return this.linkAnswer;
  };
  engineVarsDoc: EngineVars | null = { vars: [{ name: 'RULES_VAULT', set: true }], defaults: ['RULES_VAULT'], max: 32 };
  engineVarsSaved: string[][] = [];
  engineVars = async (): Promise<EngineVars | null> => this.engineVarsDoc;
  setEngineVars = async (names: string[]): Promise<EngineVars> => {
    this.engineVarsSaved.push([...names]);
    if (names.includes('FAILS')) throw new ApiError(409, 'engine_vars_refused', 'the engine does not start with these variables');
    this.engineVarsDoc = { vars: names.map((name) => ({ name, set: name === 'RULES_VAULT' })), defaults: ['RULES_VAULT'], max: 32 };
    return this.engineVarsDoc;
  };
  /** The calendar file (`time_export`); null: the hub could not say. The orders it was given; a folder `C:\\gone` is refused. */
  timeExportDoc: TimeExportState | null = { target: null, last: null, chosen: [] };
  timeExportOrders: TimeExportOrder[] = [];
  /** The calendars beside the work time, and which one each order was for. */
  timeExportOthers = new Map<TimeCalendar, TimeExportState>();
  timeExportCalendars: TimeCalendar[] = [];
  private exportOf = (calendar: TimeCalendar): TimeExportState | null => {
    const own = calendar === 'work' ? this.timeExportDoc : (this.timeExportOthers.get(calendar) ?? { target: null, last: null, chosen: [] });
    const isSet = (c: TimeCalendar): boolean => (c === 'work' ? this.timeExportDoc : this.timeExportOthers.get(c))?.target != null;
    return own && { ...own, chosen: CALENDARS.filter(isSet) };
  };
  timeExport = async (calendar: TimeCalendar = 'work'): Promise<TimeExportState | null> => this.exportOf(calendar);
  setTimeExport = async (order: TimeExportOrder, calendar: TimeCalendar = 'work'): Promise<TimeExportState> => {
    this.timeExportOrders.push(order);
    this.timeExportCalendars.push(calendar);
    let doc: TimeExportState = { target: this.exportOf(calendar)?.target ?? null, last: null, chosen: [] };
    if ('target' in order) {
      if (order.target.folder === 'C:\\gone') throw new ApiError(400, 'bad_time_export', 'the folder is not there');
      doc.target = order.target;
    } else if ('remove' in order) doc.target = null;
    else doc = { ...doc, last: { at: '2026-03-02T08:00:00Z', error: null, count: 3, open: 1, truncated: false } };
    if (calendar === 'work') this.timeExportDoc = doc;
    else this.timeExportOthers.set(calendar, doc);
    return this.exportOf(calendar)!;
  };
  /** The calendars of other programs; null: the hub could not say. A name `FAILS` is refused as the hub would. */
  calendarsDoc: CalendarsState | null = { keyring: true, reader: true, sources: [] };
  calendarOrders: CalendarOrder[] = [];
  /** Names that are refused, each with its code (the web variant's refusals). */
  calendarRefusals: Record<string, string> = {};
  calendars = async (): Promise<CalendarsState | null> => this.calendarsDoc;
  setCalendars = async (order: CalendarOrder): Promise<CalendarsState> => {
    this.calendarOrders.push(order);
    const before = this.calendarsDoc ?? { keyring: true, reader: true, sources: [] };
    if ('remove' in order) this.calendarsDoc = { ...before, sources: before.sources.filter((s) => s.id !== order.remove) };
    else if ('set' in order) this.calendarsDoc = { ...before, sources: before.sources.map((s) => (s.id === order.set ? { ...s, ...('icon' in order ? { icon: order.icon } : { released: order.class === 'devices' }) } : s)) };
    else {
      if (Object.hasOwn(this.calendarRefusals, order.name)) throw new ApiError(400, this.calendarRefusals[order.name] as string, 'said by the hub');
      if (order.name === 'FAILS') throw new ApiError(400, 'bad_request', 'a vault has 8 calendar sources at most');
      const id = String(this.calendarOrders.length).padStart(16, '0');
      const place = 'pick' in order ? { kind: 'file' as const, path: 'chosen.ics', hint: null } : 'path' in order ? { kind: 'file' as const, path: order.path, hint: null } : { kind: 'link' as const, path: null, hint: 'calendar.example.org …abc123' };
      this.calendarsDoc = { ...before, sources: [...before.sources, { id, name: order.name, ...place, readAt: null, error: null, icon: order.icon, released: false }] };
    }
    return this.calendarsDoc;
  };
  /** The events of the sources (`calendar_events`), and what was asked; `calendarFails` refuses. */
  calendarRead: ForeignRead['sources'] = [];
  calendarAsked: { from: string; to: string; tz: string; refresh?: boolean }[] = [];
  calendarFails = false;
  calendarEvents = async (query: { from: string; to: string; tz: string; refresh?: boolean }): Promise<ForeignRead> => {
    this.calendarAsked.push(query);
    if (this.calendarFails) throw new ApiError(500, 'not_read', 'no');
    return { from: query.from, to: query.to, sources: this.calendarRead };
  };
  /** The calendar address (`time_feed`); null: the hub has none. Each new one counts up (`.../feed/1.ics`). */
  timeFeedDoc: TimeFeedState | null = {
    feed: null,
    keyring: true,
    error: null,
    asked: null,
    address: null,
    netAddress: null,
    net: { at: null, choices: [{ address: '192.168.1.5', name: 'WLAN' }], error: null, elsewhere: false, listening: false },
    chosen: [],
  };
  timeFeedOrders: TimeFeedOrder[] = [];
  /** The addresses beside the work time, and which calendar each order was for. */
  timeFeedOthers = new Map<TimeCalendar, TimeFeedState>();
  timeFeedCalendars: TimeCalendar[] = [];
  private timeFeeds = 0;
  private feedOf = (calendar: TimeCalendar): TimeFeedState | null => {
    if (!this.timeFeedDoc) return null;
    const net = this.timeFeedDoc.net && { ...this.timeFeedDoc.net, at: null, error: null, elsewhere: false, listening: false };
    const own = calendar === 'work' ? this.timeFeedDoc : (this.timeFeedOthers.get(calendar) ?? { ...this.timeFeedDoc, feed: null, error: null, asked: null, net });
    const isOn = (c: TimeCalendar): boolean => (c === 'work' ? this.timeFeedDoc : this.timeFeedOthers.get(c))?.feed != null;
    return { ...own, address: null, netAddress: null, chosen: CALENDARS.filter(isOn) };
  };
  timeFeed = async (calendar: TimeCalendar = 'work'): Promise<TimeFeedState | null> => this.feedOf(calendar);
  setTimeFeed = async (order: TimeFeedOrder, calendar: TimeCalendar = 'work'): Promise<TimeFeedState> => {
    this.timeFeedOrders.push(order);
    this.timeFeedCalendars.push(calendar);
    let doc = this.feedOf(calendar);
    if (!doc) throw new ApiError(404, 'no_time_feed', 'this hub has no calendar address');
    if ('renew' in order || ('on' in order && doc.feed === null)) this.timeFeeds += 1;
    if ('on' in order) doc = { ...doc, feed: order.on };
    const net = doc.net;
    if ('net' in order && net) doc = { ...doc, net: { ...net, at: order.net, error: null, elsewhere: false, listening: order.net !== null } };
    if ('off' in order) doc = { ...doc, feed: null, net: net && { ...net, at: null, error: null, elsewhere: false, listening: false } };
    if (calendar === 'work') this.timeFeedDoc = doc;
    else this.timeFeedOthers.set(calendar, doc);
    const at = (ip: string | null | undefined): string | null => ('off' in order || !ip ? null : `http://${ip}:41000/feed/${this.timeFeeds}.ics`);
    return { ...this.feedOf(calendar)!, address: at('127.0.0.1'), netAddress: at(doc.net?.at) };
  };
  /** The mail account (`mail_account`); null: the hub has none to offer. The passwords it was given, in order. */
  mailAccountDoc: MailAccount | null = null;
  mailPasswords: (string | null)[] = [];
  mailAccount = async (): Promise<MailAccount | null> => this.mailAccountDoc;
  setMailAccount = async (account: AccountSettings | null): Promise<MailAccount> => {
    if (account?.host === 'fails.example.org') throw new ApiError(400, 'bad_mail_account', 'host is a host name');
    // as the hub: the password stays only for the same server and user
    const before = this.mailAccountDoc?.account ?? null;
    const passwordSet = account !== null && before !== null && sameLogin(before, account) && (this.mailAccountDoc?.passwordSet ?? false);
    this.mailAccountDoc = { account, passwordSet, keyring: 'ok', ready: account !== null && passwordSet, maxPerHour: 60, lastFailure: null };
    return this.mailAccountDoc;
  };
  setMailPassword = async (password: string | null): Promise<MailAccount> => {
    this.mailPasswords.push(password);
    const account = this.mailAccountDoc?.account ?? null;
    this.mailAccountDoc = { account, passwordSet: password !== null, keyring: 'ok', ready: account !== null && password !== null, maxPerHour: 60, lastFailure: null };
    return this.mailAccountDoc;
  };
  /** The state of the engine (`control`); null: the hub has no such route. `restartFails` refuses as the hub would. */
  controlDoc: HubControl | null = { engine: { ready: true, problem: null }, actions: ['restart_engine'] };
  restarts = 0;
  restartFails = false;
  /** What a new start leaves: ready, or the problem that is still there. */
  restartLeaves: HubControl['engine'] = { ready: true, problem: null };
  /** When set, a new start waits for it (to see the page while the hub starts the engine). */
  restartGate: Promise<void> | null = null;
  hubControl = async (): Promise<HubControl | null> => this.controlDoc;
  restartEngine = async (): Promise<HubControl> => {
    this.restarts += 1;
    if (this.restartGate) await this.restartGate;
    if (this.restartFails) throw new ApiError(409, 'restart_refused', 'the engine does not start anew (nvim_not_found); the one before still answers');
    this.controlDoc = { engine: this.restartLeaves, actions: ['restart_engine'] };
    return this.controlDoc;
  };
  /** ai-desktop as the hub finds it; null: the hub cannot say (the web variant). */
  aiDesktopFound: { installed: boolean; running: boolean } | null = { installed: false, running: false };
  aiDesktop = async (): Promise<{ installed: boolean; running: boolean } | null> => this.aiDesktopFound;
  /** The tasks handed to an agent, and what the hub answers (a refusal is thrown). */
  agentCalls: { id: string; mode: string; kind: string }[] = [];
  agentAnswer: { job_id: string; status: string; private: boolean; note?: string; port: number } = {
    job_id: 'j1',
    status: 'prefilled',
    private: false,
    port: 47123,
  };
  agentRefusal: ApiError | null = null;
  /** The one-time ticket `agentTicket` answers (null: none), and how often it was asked. */
  agentTicketValue: string | null = null;
  agentTicketCalls = 0;
  agentTicket = async (): Promise<string | null> => {
    this.agentTicketCalls += 1;
    return this.agentTicketValue;
  };
  handToAgent = async (id: string, mode: string, kind: string) => {
    this.agentCalls.push({ id, mode, kind });
    if (this.agentRefusal) throw this.agentRefusal;
    return this.agentAnswer;
  };
  /** Files of repositories for a local model: what the hub lists and says of the job, and what was sent and dropped. */
  codeFiles: AgentFiles | ApiError = { files: [], models: [] };
  codeSent: { id: string; model: string; files: { repo: string; file: string; sha256: string }[] }[] = [];
  codeRefusal: ApiError | null = null;
  codeState: AgentCodeState = { status: 'running' };
  codeDropped: string[] = [];
  agentFiles = async (_id: string): Promise<AgentFiles> => {
    if (this.codeFiles instanceof ApiError) throw this.codeFiles;
    return this.codeFiles;
  };
  sendAgentCode = async (id: string, model: string, files: { repo: string; file: string; sha256: string }[]) => {
    if (this.codeRefusal) throw this.codeRefusal;
    this.codeSent.push({ id, model, files });
    return { job_id: '3f9c0a1b2c3d4e5f' };
  };
  agentCodeResult = async (_job: string): Promise<AgentCodeState> => this.codeState;
  dropAgentCode = async (job: string) => {
    this.codeDropped.push(job);
  };
  /** A review or a prepared decision: what `agent_result` answers, one each (the last one again), and what was asked. */
  resultQueue: unknown[] = [];
  resultCalls: { job: string; id: string; kind: string }[] = [];
  agentResult = async (job: string, id: string, kind: string) => {
    this.resultCalls.push({ job, id, kind });
    const next = this.resultQueue.length > 1 ? this.resultQueue.shift() : this.resultQueue[0];
    if (next instanceof ApiError) throw next;
    return next ?? { status: 'running' };
  };
  confirmed: string[] = [];
  confirmDraft = async (job: string) => {
    this.confirmed.push(job);
  };
  /** "Paste an intent": the texts that were asked, and what the engine answers (an `ApiError`: its refusal). */
  intents: string[] = [];
  intentAnswer: IntentAnswer | ApiError = { action: 'tasks.new', outcome: 'would_create', area: 'pub', title: 'A finding' };
  intent = async (text: string): Promise<IntentAnswer> => {
    this.intents.push(text);
    if (this.intentAnswer instanceof ApiError) throw this.intentAnswer;
    return this.intentAnswer;
  };
  dropped: string[] = [];
  dropDraft = async (job: string) => {
    this.dropped.push(job);
  };
  /** "Suggest fields": the texts that were sent, and the status the job answers with (`running`: it never ends). */
  drafts: string[] = [];
  draftStatus = 'needs_confirmation';
  sendDraft = async (text: string) => {
    this.drafts.push(text);
    return { job_id: '0123456789abcdef', status: this.draftStatus, private: true };
  };
  draftJob = async (_job: string) => ({ status: 'running' });
  token: string | null = null;
  onUnauthorized: () => void = () => {};
  doc: Snapshot = snapshot([task('pub/a', { etag: 'e1' })]);
  areaList: HubArea[] = [{ name: 'pub', data_class: 'public' }];
  snapshotCalls: (string | null)[] = [];
  engineReady = true;
  capabilities: string[] | null = ['reorder', 'plan_new', 'eff_prio', 'estimate', 'plan_for', 'check', 'done_preview_routines'];
  hubDown = false;
  exchanged: string[] = [];
  exchangeFails = false;
  /** The next n trades are turned away for too many attempts (a 429), the ones after are not. */
  limitNext = 0;
  /** The next n trades are refused (a 401), the ones after are not. */
  failNext = 0;
  /** A trade that fails the way a dead network does, with no answer from the hub. */
  exchangeNetworkFail = false;
  /** A trade waits for this before it answers. */
  exchangeGate: Promise<void> | null = null;
  rescans = 0;
  areasCalls = 0;
  nextCalls = 0;
  /** The lists of the engine, as `lists` answers them (null: the hub has none). */
  engineListDoc: unknown = null;
  listsCalls = 0;
  /** The answers of `order` by word (a word without one is refused as the engine would). */
  orders = new Map<string, string[]>();
  orderCalls: string[] = [];

  setToken(t: string | null) {
    this.token = t;
  }
  get hasToken() {
    return this.token !== null;
  }
  get bearer() {
    return this.token ?? '';
  }
  url(p: string) {
    return p;
  }
  /** The instance `hello` names: another one is a hub that was started anew. */
  instance = 'i';
  helloCalls = 0;
  /** What `hello` says the hub does on its machine; null: a hub that does not say. */
  localActions: string[] | null = null;
  async hello() {
    this.helloCalls += 1;
    if (this.hubDown) throw new Error('down');
    return {
      instance: this.instance,
      version: '0',
      engine: { ready: this.engineReady, problem: this.engineProblem, capabilities: this.capabilities },
      ...(this.localActions ? { localActions: this.localActions } : {}),
    };
  }
  /** Each answer of `about` waits for the next of these gates first (none: it answers at once). */
  aboutGates: Promise<void>[] = [];
  aboutCalls = 0;
  /** The marker file as `about` tells of it, and the code `hello` names while the engine is not ready. */
  markerDoc: VaultMarker | null = null;
  engineProblem = 'x';
  async about() {
    this.aboutCalls += 1;
    const gate = this.aboutGates.shift();
    if (gate) await gate;
    if (this.hubDown) throw new Error('down');
    return {
      app: 'tasks-desktop',
      version: '0',
      build: null,
      os: 'test',
      arch: 'x',
      mode: null,
      engine: this.engineReady ? { version: '0', git: 'abc1234', nvim: '0' } : null,
      engineProblem: null,
      pinned: { engine: 'abc1234abc1234abc1234abc1234abc1234abc12', lib: null },
      marker: this.markerDoc,
    };
  }
  async exchange(code: string) {
    this.exchanged.push(code);
    if (this.exchangeGate) await this.exchangeGate;
    if (this.exchangeNetworkFail) throw new TypeError('network');
    if (this.limitNext > 0) {
      this.limitNext -= 1;
      throw new ApiError(429, 'too_many_attempts', 'x');
    }
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new ApiError(401, 'bad_code', 'x');
    }
    if (this.exchangeFails) throw new ApiError(401, 'bad_code', 'x');
    return 'token-1';
  }
  /** What the check job answers, one answer for each start and each ask of the state, in the order given. */
  checkAnswers: unknown[] = [];
  checkStarts: { stale?: string }[] = [];
  checkStates = 0;
  checkError: ApiError | null = null;
  async checkState() {
    this.checkStates += 1;
    if (this.checkError) throw this.checkError;
    return (this.checkAnswers.shift() ?? { state: 'idle' }) as never;
  }
  async checkStart(request: { stale?: string }) {
    this.checkStarts.push(request);
    if (this.checkError) throw this.checkError;
    return (this.checkAnswers.shift() ?? { state: 'running', id: 1 }) as never;
  }
  graphs: { id: string; direction: string }[] = [];
  graphError: ApiError | null = null;
  /** Questions of the graph that wait for these promises, in the order asked. */
  graphHold: Promise<void>[] = [];
  /** What `plan_compare` answers. */
  compareRows: unknown[] = [];
  async planCompare() {
    return { plans: this.compareRows } as never;
  }
  /** What `plan_history` answers per plan (none: the engine refuses), and the plans it was asked for. */
  planHistories = new Map<string, unknown>();
  planHistoryCalls: string[] = [];
  async planHistory(id: string) {
    this.planHistoryCalls.push(id);
    const doc = this.planHistories.get(id);
    if (doc === undefined) throw new ApiError(503, 'engine_busy', 'x');
    return doc as never;
  }

  async planFor(id: string, direction: 'needs' | 'unlocks') {
    this.graphs.push({ id, direction });
    const held = this.graphHold.shift();
    if (held) await held;
    if (this.graphError) throw this.graphError;
    return {
      kind: 'tasks.planfor',
      id,
      direction,
      total: 2,
      truncated: false,
      nodes: [
        { id, title: 'The task', status: 'open', distance: 0 },
        { id: direction === 'needs' ? 'pub/first' : 'pub/after', title: 'The other', status: 'open', distance: 1 },
      ],
      edges: [{ from: 'pub/first', to: id, kind: 'blocked_by' }],
      cycles: [],
      incomplete: [],
    } as never;
  }
  estimates: { ids?: string[]; assume?: { id: string; effort?: string; value?: number }[] }[] = [];
  /** What the next question of the matrix answers: a refusal to throw, or nothing (the default figures). */
  estimateError: ApiError | null = null;
  /** Questions that wait for these promises, one for each question, in the order asked. */
  estimateHold: Promise<void>[] = [];
  async estimate(request: { ids?: string[]; assume?: { id: string; effort?: string; value?: number }[] }) {
    this.estimates.push(request);
    const held = this.estimateHold.shift();
    if (held) await held;
    if (this.estimateError) throw this.estimateError;
    return {
      kind: 'tasks.estimate',
      tasks: request.ids?.length ?? 0,
      days: 4 + (request.assume?.length ?? 0),
      range: { low: 3, high: 6 },
      value: 7,
      n_with_effort: 1,
      n_with_value: 2,
      n_without_effort: 0,
      n_without_value: 0,
      quick_wins: [],
      unestimated: [],
      assumed: request.assume?.length ?? 0,
      incomplete: [],
    } as never;
  }
  /** While set, a read of the list does not answer (a slow engine, a busy machine). */
  holdSnapshot: Promise<void> | null = null;
  /** The next reads of the list end with these errors, one each (the guard's 408 for a read that took too long). */
  snapshotFails: ApiError[] = [];
  async snapshot(etag: string | null) {
    this.snapshotCalls.push(etag);
    if (this.holdSnapshot) await this.holdSnapshot;
    const fail = this.snapshotFails.shift();
    if (fail) throw fail;
    if (!this.token) throw new ApiError(401, 'unauthorized', 'x');
    if (etag !== null && etag === this.doc.digest) return { kind: 'not_modified' as const };
    return { kind: 'fresh' as const, doc: this.doc, etag: this.doc.digest ?? null };
  }
  /** While set, the links do not answer; `linksFail` makes them refuse (a busy engine). */
  linksHold: Promise<void> | null = null;
  linksFail = false;
  linksCalls = 0;
  async links() {
    this.linksCalls += 1;
    if (this.linksHold) await this.linksHold;
    if (this.linksFail) throw new ApiError(503, 'engine_busy', 'x');
    return {
      kind: 'tasks.links',
      rev: this.doc.rev,
      edge_count: 1,
      truncated: false,
      pairs: [],
      tasks: [{ id: 'pub/a', areas: ['lib', 'pub'] }],
    } as never;
  }
  async areas() {
    this.areasCalls += 1;
    return { areas: this.areaList, unclassified: [], private: [] };
  }
  /** The saved views the hub answers; `viewsHold` holds the answers back, one for each ask, in the order asked. */
  viewList: View[] = [];
  /** The rev the views answer (the `views_rev` of the snapshot, when a test names it). */
  viewsRev: string | null = null;
  viewsCalls = 0;
  viewsHold: Promise<void>[] = [];
  /** How many of the next reads of the views the engine refuses (busy). */
  viewsFail = 0;
  async views(): Promise<Views> {
    this.viewsCalls += 1;
    if (this.viewsFail > 0) {
      this.viewsFail -= 1;
      throw new ApiError(503, 'engine_busy', 'x');
    }
    const list = this.viewList;
    const held = this.viewsHold.shift();
    if (held) await held;
    return { kind: 'tasks.views', rev: this.viewsRev ?? `views:${list.length}`, views: list, problems: [] } as unknown as Views;
  }
  /** The groupings answer the rev of the list unless this names another (an answer of a state gone by). */
  groupingsRev: string | null = null;
  groupingsCalls = 0;
  groupingsHold: Promise<void>[] = [];
  async groupings(): Promise<Groupings> {
    this.groupingsCalls += 1;
    const rev = this.groupingsRev ?? this.doc.rev;
    const held = this.groupingsHold.shift();
    if (held) await held;
    return {
      kind: 'tasks.groupings',
      rev,
      fields: [
        { field: 'status', values: ['doing', 'open'], truncated: false, writable: true, value_type: 'string', mode: 'set' },
        { field: 'tags', values: ['ui'], truncated: false, writable: true, value_type: 'string', mode: 'tags', multi: true },
      ],
    } as unknown as Groupings;
  }
  enumsDoc: unknown = null;
  enumsCalls = 0;
  async enums() {
    this.enumsCalls += 1;
    if (this.enumsDoc === null) throw new ApiError(502, 'engine_failed', 'no ranges');
    return { enums: this.enumsDoc };
  }
  logoutCalls = 0;
  /** `logout` fails with this error when set (the hub is down). */
  logoutError: Error | null = null;
  async logout() {
    this.logoutCalls += 1;
    if (this.logoutError) throw this.logoutError;
  }
  async lists() {
    this.listsCalls += 1;
    if (this.engineListDoc === null) throw new ApiError(404, 'not_found', 'no lists');
    return this.engineListDoc as never;
  }
  /** The questions of the sums by area, and the answer (`null`: the engine has no `list_query`, a 400). */
  listGroupsCalls: SumsQuery[] = [];
  listGroupsDoc: { groups: { area: string; count: number; days: number; with_effort: number }[] } | null = {
    groups: [
      { area: 'pub', count: 3, days: 4.5, with_effort: 2 },
      { area: 'other', count: 1, days: 0, with_effort: 0 },
    ],
  };
  async listGroups(query: SumsQuery) {
    this.listGroupsCalls.push(query);
    if (this.listGroupsDoc === null) throw new ApiError(400, 'invalid_argument', 'unknown parameter group_by');
    return { kind: 'tasks.list', total: 0, offset: 0, limit: 1, items: [], incomplete: [], ...this.listGroupsDoc } as never;
  }
  async order(sort: string) {
    this.orderCalls.push(sort);
    const ids = this.orders.get(sort);
    if (ids === undefined) throw new ApiError(400, 'invalid_argument', 'no such order');
    return { rev: this.doc.rev, ids };
  }
  /** What `workOrder` answers (the entries in the order of the array), and what it was asked. */
  workOrderDoc: unknown = { kind: 'tasks.work_order', area: 'pub', variant: 'default', entries: [], held: [], incomplete: [] };
  workOrderCalls: unknown[] = [];
  /** An error `workOrder` throws instead of answering. */
  workOrderError: ApiError | null = null;
  async workOrder(query: unknown) {
    this.workOrderCalls.push(query);
    if (this.workOrderError) throw this.workOrderError;
    return this.workOrderDoc as never;
  }
  waitsCalls = 0;
  waitsDoc: unknown = {
    kind: 'tasks.waits',
    parked: 3,
    without_reason: 1,
    invalid: 0,
    keys: [{ key: 'mac', count: 2, areas: ['other', 'pub'] }],
    incomplete: [],
  };
  /** What `history` answers, and what it was asked. */
  historyDoc: unknown = {
    kind: 'tasks.history',
    since: '2026-01-01',
    until: '2026-01-03',
    resolution: 'day',
    first: '2026-01-02',
    last: '2026-01-03',
    points: [
      { day: '2026-01-01', recorded: false, done: 0, created: 1 },
      {
        day: '2026-01-02',
        recorded: true,
        done: 1,
        created: 0,
        open: 4,
        by_status: { open: 3, doing: 1, blocked: 0, decision: 0, parked: 0 },
        by_state: { ready: 2, decision: 0, waiting: 1, stuck: 0, freed: 0, parked: 1 },
        with_effort: 2,
        with_value: 3,
        effort_days: 2.5,
        value: 9,
      },
      {
        day: '2026-01-03',
        recorded: false,
        done: 0,
        created: 2,
        open: 4,
        by_status: { open: 3, doing: 1, blocked: 0, decision: 0, parked: 0 },
        by_state: { ready: 2, decision: 0, waiting: 1, stuck: 0, freed: 0, parked: 1 },
        // only the later row has the counts per priority (the capability history_dimensions): the day before has none
        by_prio: { '1': 1, '2': 2, '3': 0, none: 1 },
        with_effort: 2,
        with_value: 3,
        effort_days: 2.5,
        value: 9,
      },
    ],
    incomplete: [],
  };
  historyCalls: { area?: string; since?: string; until?: string; resolution?: string }[] = [];
  async history(query: { area?: string; since?: string; until?: string; resolution?: string }) {
    this.historyCalls.push(query);
    return this.historyDoc as never;
  }
  /**
   * What `activity` answers: a document, or one made from the question (by default one row per day of the window,
   * one task created and none finished each day). `activityCalls` is what it was asked, in order; `activityHold` holds
   * the answers back until it settles; `activityFail` makes the engine refuse.
   */
  activityDoc: unknown | ((query: ActivityQuery) => unknown) = (query: ActivityQuery) => activityOf(query);
  activityCalls: ActivityQuery[] = [];
  activityHold: Promise<void> | null = null;
  activityFail = false;
  /** What `brief` answers; null: a hub without the route. */
  phoneViewDoc = { paired: false, told: false, brief: false };
  async phoneView(): Promise<{ paired: boolean; told: boolean; brief: boolean }> {
    return this.phoneViewDoc;
  }
  async phoneViewTold(): Promise<void> {}
  async phoneBrief(): Promise<void> {}
  briefDoc: unknown = null;
  async setBriefMine(_address: string, _mine: boolean): Promise<void> {}
  async brief(_since: number, _until: number): Promise<unknown> {
    if (this.briefDoc === null) throw new ApiError(404, 'not_found', 'no such route');
    return this.briefDoc;
  }

  /** What `repos/commits` answers; null: a hub without the route. */
  commitDoc: unknown = null;
  commitAsks: string[] = [];
  async repoCommits(since: string, until: string): Promise<unknown> {
    this.commitAsks.push(`${since}..${until}`);
    if (this.commitDoc === null) throw new ApiError(404, 'not_found', 'no such route');
    return this.commitDoc;
  }

  async activity(query: ActivityQuery, signal?: AbortSignal): Promise<Activity> {
    this.activityCalls.push(query);
    if (this.activityHold) await this.activityHold;
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (this.activityFail) throw new ApiError(503, 'engine_busy', 'x');
    const doc = typeof this.activityDoc === 'function' ? (this.activityDoc as (q: ActivityQuery) => unknown)(query) : this.activityDoc;
    return doc as Activity;
  }
  /** What `release_state` answers; null: the engine refuses. `releaseCalls` counts the questions. */
  releaseDoc: unknown = null;
  releaseCalls = 0;
  /** What `claims_refresh` answers; null: the engine refuses. `claimsCalls` counts the questions. */
  claimsDoc: unknown = null;
  claimsCalls = 0;
  async claimsRefresh() {
    this.claimsCalls += 1;
    if (this.claimsDoc === null) throw new ApiError(503, 'engine_busy', 'x');
    return this.claimsDoc as never;
  }
  async releaseState() {
    this.releaseCalls += 1;
    if (this.releaseDoc === null) throw new ApiError(503, 'engine_busy', 'x');
    return this.releaseDoc as never;
  }
  async waits() {
    this.waitsCalls += 1;
    return this.waitsDoc as never;
  }
  /** The answer of `machines`, and what it was asked. */
  machinesDoc: unknown = null;
  machinesAsked: unknown[] = [];
  async machines(query: unknown) {
    this.machinesAsked.push(query);
    if (this.machinesDoc === null) throw new TypeError('machines is not faked here');
    return this.machinesDoc as never;
  }
  /**
   * The finished tasks (`tasks.finished`): a document, or one made from the question. Until a test sets one the call
   * fails, as it did while the double had no `finished` (the views that ask treat that as "cannot say").
   */
  finishedDoc: unknown | ((query: FinishedQuery) => unknown) = null;
  finishedQueries: FinishedQuery[] = [];
  async finished(query: FinishedQuery) {
    this.finishedQueries.push(query);
    if (this.finishedDoc === null) throw new TypeError('finished is not faked here');
    const doc = typeof this.finishedDoc === 'function' ? this.finishedDoc(query) : this.finishedDoc;
    return doc as never;
  }
  /** The learning paths (`tasks.paths`) and each path by id (`tasks.path`); a path not in here is `not_found`. */
  pathsDoc: unknown = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [], incomplete: [] };
  pathDocs = new Map<string, unknown>();
  pathCalls: string[] = [];
  /**
   * Each answer of `path` waits for the next of these gates first (none: it answers at once). The answer is the
   * document as it was when asked, as a hub answers: a gate held open lets a later question overtake an earlier one.
   */
  pathGates: Promise<void>[] = [];
  /** Each answer of `paths` waits for the next of these gates first, with the document as it was when asked. */
  pathsGates: Promise<void>[] = [];
  async paths(_signal?: AbortSignal, includeDone = false) {
    this.pathCalls.push(includeDone ? 'paths include_done' : 'paths');
    const doc = this.pathsDoc;
    const gate = this.pathsGates.shift();
    if (gate) await gate;
    return doc as never;
  }
  /** `paths` with `levels: true` (capability `paths_levels`): `pathsLevelsDoc`, else `pathsDoc`. */
  pathsLevelsDoc: unknown = null;
  async pathsWithLevels(_signal?: AbortSignal, includeDone = false) {
    this.pathCalls.push(includeDone ? 'paths include_done levels' : 'paths levels');
    return (this.pathsLevelsDoc ?? this.pathsDoc) as never;
  }
  /**
   * The reads of the tab "Lernpläne" over all paths: per read a document or one made from the question; until a test
   * sets one the call fails like an engine without the capability (`not_supported`). Each question is kept in order.
   */
  learnDocs: Partial<Record<LearnReadName, unknown>> = {};
  learnQueries: [LearnReadName, unknown][] = [];
  /**
   * Each answer of a read of the tab waits for the next of these gates first (none: it answers at once), with the
   * document as it was when asked.
   */
  learnGates: Promise<void>[] = [];
  private async learnRead(name: LearnReadName, query: unknown) {
    this.learnQueries.push([name, query]);
    const doc = this.learnDocs[name];
    const gate = this.learnGates.shift();
    if (gate) await gate;
    if (doc === undefined) throw new ApiError(400, 'not_supported', `${name} is not faked here`);
    return (typeof doc === 'function' ? (doc as (q: unknown) => unknown)(query) : doc) as never;
  }
  learnNext(query: unknown = {}) {
    return this.learnRead('learn_next', query);
  }
  learnNotes(query: unknown = {}) {
    return this.learnRead('learn_notes', query);
  }
  learnEvidence(query: unknown = {}) {
    return this.learnRead('learn_evidence', query);
  }
  learnQuestions(query: unknown = {}) {
    return this.learnRead('learn_questions', query);
  }
  learnHistory(query: unknown = {}) {
    return this.learnRead('learn_history', query);
  }
  /** The answer of `decisions`: a document, or a function of the question. */
  decisionsDoc: unknown;
  decisionsAsked: unknown[] = [];
  async decisions(query: unknown = {}) {
    this.decisionsAsked.push(query);
    const doc = this.decisionsDoc;
    if (doc === undefined) throw new ApiError(400, 'not_supported', 'decisions is not faked here');
    return (typeof doc === 'function' ? (doc as (q: unknown) => unknown)(query) : doc) as never;
  }
  competences(query: unknown = {}) {
    return this.learnRead('competences', query);
  }
  async path(id: string) {
    this.pathCalls.push(`path ${id}`);
    const doc = this.pathDocs.get(id);
    const gate = this.pathGates.shift();
    if (gate) await gate;
    if (doc === undefined) throw new ApiError(404, 'not_found', `no path ${id}`);
    return doc as never;
  }
  /** What `milestones` answers (its items), what was asked, and the documents `milestone` answers by id. */
  milestoneItems: unknown[] = [];
  milestonesQueries: Array<{ area?: string }> = [];
  milestonesError: ApiError | null = null;
  async milestones(query: { area?: string } = {}) {
    this.milestonesQueries.push({ ...query });
    if (this.milestonesError) throw this.milestonesError;
    return { kind: 'tasks.milestones', schema: 1, items: this.milestoneItems, incomplete: [] } as never;
  }
  milestoneDocs = new Map<string, unknown>();
  milestoneCalls: string[] = [];
  async milestone(id: string) {
    this.milestoneCalls.push(id);
    const doc = this.milestoneDocs.get(id);
    if (doc === undefined) throw new ApiError(404, 'not_found', `no milestone ${id}`);
    return doc as never;
  }
  /** The learning tree of each task (`task_tree`), what was asked, and a gate to hold an answer back. */
  taskTrees = new Map<string, unknown>();
  taskTreeCalls: string[] = [];
  taskTreeGates: Promise<void>[] = [];
  async taskTree(id: string) {
    this.taskTreeCalls.push(id);
    const doc = this.taskTrees.get(id);
    const gate = this.taskTreeGates.shift();
    if (gate) await gate;
    if (doc === undefined) throw new ApiError(404, 'not_found', `no task ${id}`);
    return doc as never;
  }
  /** The categories each question of `next` left out, in order; and what it answers (none: no task). */
  nextAsked: string[][] = [];
  nextAnswer: ((notCategory: readonly string[]) => Partial<Next>) | null = null;
  async next(notCategory: readonly string[] = []) {
    this.nextCalls += 1;
    this.nextAsked.push([...notCategory]);
    return { alternatives: [], cdx: [], incomplete: [], ...this.nextAnswer?.(notCategory) } as Next;
  }
  taskSignals: AbortSignal[] = [];
  /** The body every task's document has. */
  taskBody = 'body';
  /** Each read of a task waits for the first of these, if any (a read on its way). */
  taskGates: Promise<void>[] = [];
  /** More of every task's document (its questions, rounds, ...). */
  taskExtra: Partial<TaskDocument> = {};
  async task(id: string, signal?: AbortSignal): Promise<TaskDocument> {
    if (signal) this.taskSignals.push(signal);
    // The task as it is when asked, not when the gate opens: the hub reads the file at once.
    const listed = this.doc.tasks.find((t) => t.id === id);
    const gate = this.taskGates.shift();
    if (gate) await gate;
    return { task: listed, body: this.taskBody, steps: [], ...this.taskExtra } as never;
  }
  /**
   * The finished tasks `finishedTask` knows by id (the document as the engine gives it); one not in here is
   * `not_found`. Each answer waits for the next of `finishedTaskGates` first; the signals asked with are kept.
   */
  finishedTasks = new Map<string, Partial<TaskDocument>>();
  finishedTaskAsked: string[] = [];
  finishedTaskSignals: AbortSignal[] = [];
  finishedTaskGates: Promise<void>[] = [];
  async finishedTask(id: string, signal?: AbortSignal): Promise<TaskDocument> {
    this.finishedTaskAsked.push(id);
    if (signal) this.finishedTaskSignals.push(signal);
    const gate = this.finishedTaskGates.shift();
    if (gate) await gate;
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const doc = this.finishedTasks.get(id);
    if (!doc) throw new ApiError(404, 'not_found', `no such finished task: ${id}`);
    return { kind: 'tasks.task', finished: true, body: '', steps: [], ...doc } as never;
  }
  /** The meetings the hub knows (`meetings`, `meeting`), what was asked of them, and the proposals of the quick line. */
  meetingItems: MeetingEntry[] = [];
  meetingBodies = new Map<string, Partial<MeetingDocument>>();
  meetingQueries: Record<string, unknown>[] = [];
  meetingReads: string[] = [];
  meetingParses: string[] = [];
  /** The proposal `meetingParse` answers (a refusal: the error it throws). */
  parseAnswer: Partial<MeetingParse> | ApiError | null = null;
  /** Holds the answer of `meetings` back until it is settled (a reading on its way). */
  holdMeetings: Promise<void> | null = null;
  /** Holds the answer of `meeting` (one meeting) back; and an error `meetings` throws instead of answering. */
  holdMeeting: Promise<void> | null = null;
  meetingsError: ApiError | null = null;
  /** Pages of this many meetings, as the engine pages them (`offset`, `next_offset`); null: one page holds all. */
  meetingPageSize: number | null = null;
  /**
   * The most occurrences of a series the engine lists in a window, counted from `since` (`MAX_OCCURRENCES`, 500 in the
   * engine); null: no cut. The double holds one series, so the cut is of all its meetings.
   */
  meetingCap: number | null = null;
  /** The calendar entries that are no meetings the double holds, and the sums it answers with (as the engine counted). */
  timeItems: TimeEntryItem[] = [];
  timeSums: TimeSum[] = [];
  /** The gaps between them, as the engine gives them (capability `time_gaps`); study time has none. */
  timeGaps: TimeGap[] = [];
  /** The same of the private study time (`calendar: 'study'`), of which no type counts as work time. */
  studyItems: TimeEntryItem[] = [];
  studySums: TimeSum[] = [];
  timeQueries: Array<{ since: string; until: string; calendar?: 'study' }> = [];
  /** The lists every document about the entries carries: the built-in ones, or with those of the vault (`typesRest`). */
  private get vaultTypes(): TimeTypes['time_types'] {
    return this.typesRest.time_types ?? [...FALLBACK_BOOK.types];
  }
  private get vaultCategories(): TimeTypes['time_categories'] {
    return this.typesRest.time_categories ?? [...FALLBACK_BOOK.categories];
  }
  async timeEntries(query: { since: string; until: string; calendar?: 'study' }): Promise<TimeEntries> {
    this.timeQueries.push({ ...query });
    const study = query.calendar === 'study';
    const items = (study ? this.studyItems : this.timeItems).filter((e) => e.date >= query.since && e.date <= query.until);
    return {
      kind: 'tasks.time_entries',
      schema: 1,
      since: query.since,
      until: query.until,
      ...(study ? { calendar: 'study' } : {}),
      types: this.vaultTypes.map((x) => x.name),
      time_types: this.vaultTypes.map((x) => (study ? { ...x, counts_as_work: false, reduces_target: false } : x)),
      time_categories: this.vaultCategories,
      reasons: ['vacation', 'sick', 'holiday', 'comp_time'],
      items,
      sums: (study ? this.studySums : this.timeSums).filter((x) => (x.date ?? '') >= query.since && (x.date ?? '') <= query.until),
      totals: [],
      ...(this.capabilities?.includes('time_gaps') ? { gaps: study ? [] : this.timeGaps.filter((g) => g.date >= query.since && g.date <= query.until) } : {}),
      problems: [],
      incomplete: [],
    } as unknown as TimeEntries;
  }
  /**
   * The figures `timeStats` answers, as the engine counted them: the rows of the days by date (`days`), and the rest of
   * the answer (months, totals, problems); a window gets a row for each of its days, empty where none is set.
   */
  statsDays = new Map<string, Partial<TimeStatsPeriod>>();
  statsRest: Partial<TimeStats> = {};
  statsQueries: Array<{ since: string; until: string }> = [];
  statsError: ApiError | null = null;
  /** Holds the answer of `timeStats` back until it is settled (figures on their way). */
  holdStats: Promise<void> | null = null;
  async timeStats(query: { since: string; until: string }): Promise<TimeStats> {
    this.statsQueries.push({ ...query });
    if (this.holdStats) await this.holdStats;
    if (this.statsError) throw this.statsError;
    const days: TimeStatsPeriod[] = [];
    for (let day = query.since; day <= query.until; day = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
      days.push({ period: day, from: day, to: day, dates: 1, work: 0, by_type: [], all_day: [], ...this.statsDays.get(day) });
    }
    return {
      kind: 'tasks.time_stats',
      schema: 1,
      since: query.since,
      until: query.until,
      types: this.vaultTypes.map((x) => x.name),
      time_types: this.vaultTypes,
      time_categories: this.vaultCategories,
      reasons: ['vacation', 'sick', 'holiday', 'comp_time'],
      zones: [],
      totals: [],
      days,
      weeks: [],
      months: [],
      years: [],
      tags: [],
      weekdays: [],
      quarters: [],
      problems: [],
      ...this.statsRest,
    } as unknown as TimeStats;
  }
  /** What `timeTypes` answers beside the built-in lists: the lists with those of the vault, the notes. */
  typesRest: Partial<TimeTypes> = {};
  typesAsked = 0;
  async timeTypes(): Promise<TimeTypes> {
    this.typesAsked += 1;
    return {
      kind: 'tasks.time_type_list',
      schema: 1,
      time_types: [...FALLBACK_BOOK.types],
      time_categories: [...FALLBACK_BOOK.categories],
      notes: [],
      incomplete: [],
      ...this.typesRest,
    } as unknown as TimeTypes;
  }
  /** What `timeByPath` answers beside its window: the rows of the paths and the problems (as the engine counted them). */
  byPathRest: Partial<TimeByPath> = {};
  byPathQueries: Array<{ since: string; until: string }> = [];
  byPathError: ApiError | null = null;
  async timeByPath(query: { since: string; until: string }): Promise<TimeByPath> {
    this.byPathQueries.push({ ...query });
    if (this.byPathError) throw this.byPathError;
    const none = { minutes: 0, days: 0, count: 0 };
    return {
      kind: 'tasks.time_by_path',
      schema: 1,
      since: query.since,
      until: query.until,
      totals: { work: none, study: none, total: none, overlap: 0 },
      paths: [],
      problems: [],
      incomplete: [],
      ...this.byPathRest,
    } as unknown as TimeByPath;
  }
  async meetings(query: { task?: string; area?: string; since?: string; until?: string; limit?: number; offset?: number }): Promise<Meetings> {
    this.meetingQueries.push({ ...query });
    if (this.holdMeetings) await this.holdMeetings;
    if (this.meetingsError) throw this.meetingsError;
    // as the engine: the meetings whose days touch the window (default: 30 days back, 90 ahead of 2026-11-19 here)
    const since = query.since ?? '2026-10-20';
    const until = query.until ?? '2027-02-17';
    const all = this.meetingItems.filter(
      (m) =>
        (query.task === undefined || m.tasks.includes(query.task)) &&
        (m.starts_at ?? '').slice(0, 10) <= until &&
        (m.ends_at ?? m.starts_at ?? '').slice(0, 10) >= since,
    );
    const items = this.meetingCap === null ? all : all.slice(0, this.meetingCap);
    if (this.meetingPageSize !== null) {
      const offset = query.offset ?? 0;
      const size = this.meetingPageSize;
      const next = offset + size < items.length ? offset + size : undefined;
      const page = items.slice(offset, offset + size);
      return { kind: 'tasks.meetings', items: page, total: items.length, offset, limit: size, ...(next === undefined ? {} : { next_offset: next }), undated: 0, incomplete: [] } as unknown as Meetings;
    }
    return { kind: 'tasks.meetings', items, total: items.length, offset: 0, limit: 100, undated: 0, incomplete: [] } as unknown as Meetings;
  }
  /**
   * The images asked (`kind id file`, with ` if <tag>` when the page held one), and what `asset` answers for a file
   * (missing: null). The tag of an answer is the blob's size and type, and of `assetTags` where one is set; a read with
   * that tag answers 'same'.
   */
  assetReads: string[] = [];
  assetAnswers = new Map<string, Blob>();
  assetTags = new Map<string, string>();
  async asset(kind: string, id: string, file: string, held?: string): Promise<AssetAnswer> {
    this.assetReads.push(`${kind} ${id} ${file}${held ? ` if ${held}` : ''}`);
    const blob = this.assetAnswers.get(file);
    if (!blob) return null;
    const tag = this.assetTags.get(file) ?? `"${blob.size}-${blob.type}"`;
    return held === tag ? 'same' : { blob, tag };
  }
  /**
   * The parts of recordings asked (`kind id file range`), and the recording `media` holds for a file (missing: 404). A
   * part is at most `mediaPart` bytes, as the hub's is at most 4 MiB.
   */
  mediaReads: string[] = [];
  mediaAnswers = new Map<string, Blob>();
  mediaPart = 4;
  /** The chapters of the recordings of each item (`chapters`), and what was asked. Without an entry: no recordings. */
  chaptersDocs = new Map<string, unknown>();
  chaptersCalls: string[] = [];
  async chapters(id: string) {
    this.chaptersCalls.push(id);
    const doc = this.chaptersDocs.get(id);
    if (doc instanceof Error) throw doc;
    return (doc ?? { kind: 'tasks.chapters', rev: 'r', digest: 'd', id, recordings: [], valid: true, problems: [] }) as never;
  }

  /** Whether takt is on the PC of the hub, what was opened in it, and how the hub refuses (none: it opens). */
  takt = false;
  taktOpened: string[] = [];
  async taktAvailable() {
    return { available: this.takt };
  }
  async openInTakt(kind: string, id: string, file: string, atMs: number): Promise<void> {
    this.taktOpened.push(`${kind} ${id} ${file} ${atMs}`);
    if (this.vaultError) throw this.vaultError;
  }

  async media(kind: string, id: string, file: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
    signal.throwIfAborted();
    this.mediaReads.push(`${kind} ${id} ${file} ${headers.Range ?? ''}`);
    const blob = this.mediaAnswers.get(file);
    if (!blob) return new Response('', { status: 404 });
    const start = Number(/^bytes=(\d+)-$/.exec(headers.Range ?? '')?.[1] ?? 0);
    const part = new Uint8Array(await blob.slice(start, start + this.mediaPart).arrayBuffer());
    return new Response(part, {
      status: 206,
      headers: {
        'Content-Range': `bytes ${start}-${start + part.byteLength - 1}/${blob.size}`,
        ETag: `"m${blob.size}"`,
        'Content-Type': blob.type,
      },
    });
  }
  /** The boards saved, and what `board` answers next (none: saved as asked; an error: thrown). */
  boards: BoardRequest[] = [];
  boardAnswers: (BoardSaved | Error)[] = [];
  async board(body: BoardRequest): Promise<{ results: BoardSaved[] }> {
    this.boards.push(body);
    const next = this.boardAnswers.shift();
    if (next instanceof Error) throw next;
    const saved: BoardSaved = {
      ok: true,
      asset: `assets/boards/${body.name}.ink.json`,
      preview: `assets/boards/${body.name}.svg`,
      etag: `sha256:${String(this.boards.length).padStart(16, '0')}`,
      created: body.if_match === undefined,
    };
    return { results: [next ?? saved] };
  }
  /** The ids whose picture was asked, and what `meetingThumb` answers (null: no picture). */
  thumbReads: string[] = [];
  thumbAnswer: Blob | null = null;
  async meetingThumb(id: string): Promise<Blob | null> {
    this.thumbReads.push(id);
    return this.thumbAnswer;
  }
  /** The ids whose transcript was read, and the text `meetingTranscript` answers (null: none to read). */
  transcriptReads: string[] = [];
  transcriptAnswer: string | null = null;
  /** Holds the answers of `meetingTranscript` back until it settles (none: they come at once). */
  transcriptHold: Promise<void> | null = null;
  async meetingTranscript(id: string): Promise<string | null> {
    this.transcriptReads.push(id);
    if (this.transcriptHold) await this.transcriptHold;
    return this.transcriptAnswer;
  }
  async meeting(id: string): Promise<MeetingDocument> {
    this.meetingReads.push(id);
    if (this.holdMeeting) await this.holdMeeting;
    const meeting = this.meetingItems.find((m) => m.id === id);
    if (!meeting) throw new ApiError(404, 'not_found', 'no such meeting');
    return {
      kind: 'tasks.meeting',
      meeting,
      body: '',
      body_truncated: false,
      agenda: [],
      participants: [],
      documents: [],
      followups: [],
      ...this.meetingBodies.get(id),
    } as unknown as MeetingDocument;
  }
  async meetingParse(text: string): Promise<MeetingParse> {
    this.meetingParses.push(text);
    if (this.parseAnswer instanceof ApiError) throw this.parseAnswer;
    return {
      kind: 'tasks.meetingparse',
      title: text,
      fields: { date: '2026-01-01' },
      all_day: true,
      assumed: ['date'],
      problems: [],
      ...this.parseAnswer,
    } as MeetingParse;
  }
  /**
   * The checklists the hub knows (`checklists`) and the entries of each (`checklist`, by list id), with every question
   * asked of `checklist`. The filter is the engine's: the double answers every entry of the list and the test reads the
   * question it was asked.
   */
  checklistLists: { id: string; title: string; created: string; total: number; open: number; etag: string }[] = [];
  checklistEntries = new Map<string, ChecklistEntry[]>();
  checklistQueries: ChecklistQuery[] = [];
  /** How many entries one answer of `checklist` holds (`next_offset` beyond); none: all of them. */
  checklistPageSize: number | null = null;
  /** Holds the answers of `checklist` back until it is settled (a read on its way). */
  holdChecklist: Promise<void> | null = null;
  /** The files sent through `upload` (a picture pasted, a file chosen), and the answer: the asset in the folder of its kind. */
  uploads: { id: string; name: string; kind?: string }[] = [];
  async upload(id: string, file: File, kind?: string): Promise<Result> {
    this.uploads.push({ id, name: file.name, ...(kind ? { kind } : {}) });
    const folder = kind === 'image' ? 'images' : kind === 'transcript' ? 'transcripts' : kind === 'video' ? 'videos' : kind === 'badge' ? 'badges' : kind;
    const asset = `assets/${folder ? `${folder}/` : ''}${file.name}`;
    return {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [{ n: 1, op: 'attach', id, ok: true, outcome: 'changed', changed_ids: [id], asset, link: `![${file.name}](${asset})` }],
    } as unknown as Result;
  }
  async checklists(): Promise<Checklists> {
    return { kind: 'tasks.checklists', items: this.checklistLists } as unknown as Checklists;
  }
  async checklist(query: ChecklistQuery): Promise<ChecklistDocument> {
    this.checklistQueries.push({ ...query });
    if (this.holdChecklist) await this.holdChecklist;
    const list = this.checklistLists.find((l) => l.id === query.id);
    if (!list) throw new ApiError(404, 'not_found', 'no such list');
    const all = this.checklistEntries.get(query.id) ?? [];
    // The state of the filter as the engine reads it (an entry is done when it carries the day it was ticked).
    // The tag and the words as the engine reads them: the tag one of the entry's, every word in the title, text or tags.
    const words = (query.q ?? '').toLowerCase().split(/\s+/).filter((w) => w !== '');
    const matched = all.filter(
      (e) =>
        (query.state === undefined || (e.done !== undefined) === (query.state === 'done')) &&
        (query.tag === undefined || e.tags.includes(query.tag)) &&
        words.every((w) => `${e.title}\n${e.text ?? ''}\n${e.tags.join(' ')}`.toLowerCase().includes(w)),
    );
    const offset = query.offset ?? 0;
    const size = this.checklistPageSize ?? 100;
    const items = matched.slice(offset, offset + size);
    const next = offset + size < matched.length ? offset + size : undefined;
    const counts = new Map<string, number>();
    for (const e of all) for (const tag of e.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return {
      kind: 'tasks.checklist',
      list: { id: list.id, title: list.title, created: list.created, etag: list.etag },
      state: query.state ?? 'all',
      total: all.length,
      matching: matched.length,
      offset,
      limit: size,
      ...(next === undefined ? {} : { next_offset: next }),
      tags: [...counts].map(([tag, count]) => ({ tag, count })).toSorted((a, b) => (a.tag < b.tag ? -1 : 1)),
      items,
      incomplete: [],
    } as unknown as ChecklistDocument;
  }
  /** The contacts the hub knows (`contacts`, `contact`), what was asked of them, and the pages they come in. */
  contactItems: ContactEntry[] = [];
  contactReads: string[] = [];
  contactQueries: Record<string, unknown>[] = [];
  contactsError: ApiError | null = null;
  /** Holds the answer of `contacts` back until it is settled (a reading on its way). */
  holdContacts: Promise<void> | null = null;
  contactPageSize: number | null = null;
  async contacts(query: { area?: string; limit?: number; offset?: number } = {}): Promise<Contacts> {
    this.contactQueries.push({ ...query });
    if (this.holdContacts) await this.holdContacts;
    if (this.contactsError) throw this.contactsError;
    const items = this.contactItems.filter((c) => query.area === undefined || c.area === query.area);
    const size = this.contactPageSize ?? 100;
    const offset = query.offset ?? 0;
    const page = items.slice(offset, offset + size);
    const next = offset + size < items.length ? offset + size : undefined;
    return { kind: 'tasks.contacts', items: page, total: items.length, offset, limit: size, ...(next === undefined ? {} : { next_offset: next }), incomplete: [] } as unknown as Contacts;
  }
  async contact(id: string): Promise<ContactDocument> {
    this.contactReads.push(id);
    const contact = this.contactItems.find((c) => c.id === id);
    if (!contact) throw new ApiError(404, 'not_found', 'no such contact');
    return { kind: 'tasks.contact', contact, body: '', body_truncated: false, notes: '', ...this.contactBodies.get(id) } as unknown as ContactDocument;
  }
  /** The reports and reference works the double lists, and the text and references each one is read with. */
  reportItems: ReportEntry[] = [];
  reportDocs = new Map<string, { text: string; refs: ReportDocument['refs'] }>();
  reportQueries: { area?: string; kind?: string; search?: string }[] = [];
  reportReads: string[] = [];
  async reports(query: { area?: string; kind?: 'report' | 'reference'; search?: string } = {}): Promise<Reports> {
    this.reportQueries.push({ ...query });
    // as the engine: every word of `search` in the title, the tags or the text
    const words = (query.search ?? '').toLowerCase().split(/\s+/).filter((w) => w !== '');
    const holds = (r: ReportEntry): boolean => {
      const hay = `${r.title}\n${(r.tags ?? []).join('\n')}\n${this.reportDocs.get(r.id)?.text ?? ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    };
    const items = this.reportItems.filter(
      (r) => (query.area === undefined || r.area === query.area) && (query.kind === undefined || r.kind === query.kind) && holds(r),
    );
    return { kind: 'tasks.reports', items, incomplete: [] } as unknown as Reports;
  }
  namedBy = new Map<string, ReportNamedByDocument['items']>();
  namedByAsked: string[] = [];
  namedByDone = new Map<string, ReportNamedByDocument['items']>();
  /** Set by a test to hold the answer with the finished tasks back; it gets the signal of the request. */
  namedByDoneGate: ((signal?: AbortSignal) => Promise<void>) | null = null;
  async reportNamedBy(id: string, signal?: AbortSignal, finished?: boolean): Promise<ReportNamedByDocument> {
    this.namedByAsked.push(finished ? `${id}?finished` : id);
    if (finished) await this.namedByDoneGate?.(signal);
    const items = [...(this.namedBy.get(id) ?? []), ...(finished ? (this.namedByDone.get(id) ?? []) : [])];
    return { kind: 'tasks.report_named_by', id, items, total: items.length, incomplete: [] } as unknown as ReportNamedByDocument;
  }

  async report(id: string): Promise<ReportDocument> {
    this.reportReads.push(id);
    const report = this.reportItems.find((r) => r.id === id);
    if (!report) throw new ApiError(404, 'not_found', 'no such report');
    const doc = this.reportDocs.get(id) ?? { text: `# ${report.title}\n`, refs: [] };
    return { kind: 'tasks.report', report, text: doc.text, text_truncated: false, refs: doc.refs } as unknown as ReportDocument;
  }
  /** The files of the reports (`<report id>\n<path>` to the bytes, `too_large`, or a text cut after its first part). */
  reportFiles = new Map<string, { text: string; truncated?: boolean; type?: string } | 'too_large'>();
  reportFileReads: [string, string][] = [];
  reportFileReveals: [string, string][] = [];
  async reportFile(id: string, path: string): Promise<ReportFileAnswer> {
    this.reportFileReads.push([id, path]);
    const file = this.reportFiles.get(`${id}\n${path}`);
    if (file === undefined) return null;
    if (file === 'too_large') return 'too_large';
    return { blob: new Blob([file.text], { type: file.type ?? 'text/plain' }), truncated: file.truncated === true };
  }
  async revealReportFile(id: string, path: string): Promise<void> {
    this.reportFileReveals.push([id, path]);
  }
  /** The rules the double knows (`tasks.rule`), and what was asked; any other id is not_found. */
  ruleDocs = new Map<string, { rule: RuleDocument['rule']; text: string }>();
  ruleReads: string[] = [];
  /** A failure of every rule read that is no not_found (the hub or the engine away); null: none. */
  ruleFailure: Error | null = null;
  async rule(id: string): Promise<RuleDocument> {
    this.ruleReads.push(id);
    if (this.ruleFailure) throw this.ruleFailure;
    const doc = this.ruleDocs.get(id);
    if (!doc) throw new ApiError(404, 'not_found', 'no such rule');
    return { kind: 'tasks.rule', rule: doc.rule, text: doc.text, text_truncated: false } as unknown as RuleDocument;
  }
  contactBodies = new Map<string, Partial<ContactDocument>>();
  /** What `contacts_export` was asked and what it answers (the text of the file and how many contacts it holds). */
  exportQueries: ContactsExportQuery[] = [];
  exportAnswer: { text: string; count: number; skipped?: string[] } = { text: 'BEGIN:VCARD\r\nEND:VCARD\r\n', count: 1 };
  async contactsExport(query: ContactsExportQuery): Promise<ContactsExport> {
    this.exportQueries.push({ ...query });
    return { kind: 'tasks.contacts_export', format: query.format, incomplete: [], ...this.exportAnswer } as unknown as ContactsExport;
  }
  searches: string[] = [];
  searchStatus: 'ready' | 'building' = 'ready';
  async search(query: string) {
    this.searches.push(query);
    return {
      status: this.searchStatus,
      indexed: 1,
      total: 1,
      hits: [{ id: 'pub/a', score: 1, snippet: { text: 'x needle y', marks: [[2, 8]] as [number, number][], more_before: false, more_after: false } }],
    };
  }
  async rescan() {
    this.rescans += 1;
  }
  vaultDoc: VaultList | null = {
    active: 'main',
    vaults: [
      { name: 'main', label: 'tasks-vault', main: true },
      { name: 'native', label: 'wkdbook-native', main: false },
    ],
  };
  vaultCalls: string[] = [];
  vaultError: ApiError | null = null;
  vaultsCalls = 0;
  /** The next asks for the list of vaults fail with this status (an error of the hub, not "there is none"). */
  vaultsFailWith: number | null = null;
  /** While set, the hub does not name its vault yet. */
  holdVaults: Promise<void> | null = null;
  async vaults(): Promise<VaultList> {
    this.vaultsCalls += 1;
    if (this.holdVaults) await this.holdVaults;
    if (this.vaultsFailWith !== null) throw new ApiError(this.vaultsFailWith, 'broken', 'the hub errs');
    if (!this.vaultDoc) throw new ApiError(404, 'vaults_unavailable', 'no list');
    return this.vaultDoc;
  }
  async addVault(name: string, path: string): Promise<void> {
    this.vaultCalls.push(`add ${name} ${path}`);
    if (this.vaultError) throw this.vaultError;
    if (this.vaultDoc) {
      this.vaultDoc = { ...this.vaultDoc, vaults: [...this.vaultDoc.vaults, { name, label: 'x', main: false }] };
    }
  }
  async moveVault(name: string, path: string): Promise<boolean> {
    this.vaultCalls.push(`move ${name} ${path}`);
    if (this.vaultError) throw this.vaultError;
    return this.vaultDoc?.active === name;
  }
  async removeVault(name: string): Promise<void> {
    this.vaultCalls.push(`remove ${name}`);
    if (this.vaultError) throw this.vaultError;
    if (this.vaultDoc) {
      this.vaultDoc = { ...this.vaultDoc, vaults: this.vaultDoc.vaults.filter((v) => v.name !== name) };
    }
  }
  async openFinding(file: string): Promise<void> {
    this.vaultCalls.push(`open finding ${file}`);
    if (this.vaultError) throw this.vaultError;
  }

  async openInEditor(id: string, kind?: 'competence'): Promise<void> {
    this.vaultCalls.push(kind ? `open ${kind} ${id}` : `open ${id}`);
    if (this.vaultError) throw this.vaultError;
  }
  /** What the hub says of the places of a task (none: it cannot say), and the places that were opened (`<id> <index>`). */
  docmapDoc: DocmapPlaces | null = null;
  docmapOpened: string[] = [];
  docmapAsked = 0;
  async docmapPlaces(): Promise<DocmapPlaces> {
    this.docmapAsked += 1;
    if (!this.docmapDoc) throw new Error('no hub');
    return this.docmapDoc;
  }
  async openInDocmap(id: string, index: number): Promise<void> {
    this.docmapOpened.push(`${id} ${index}`);
    if (this.vaultError) throw this.vaultError;
  }
  /** The commits testing-desktop was asked to show, and how the hub refuses (none: it opens). */
  commitsShown: string[][] = [];
  commitsError: Error | null = null;
  async showCommitsCi(commits: readonly string[]): Promise<void> {
    this.commitsShown.push([...commits]);
    if (this.commitsError) throw this.commitsError;
  }
  /** The machines testing-desktop was asked to show; refused as the commits are. */
  machinesShown: string[] = [];
  async showTestingMachine(name: string): Promise<void> {
    this.machinesShown.push(name);
    if (this.commitsError) throw this.commitsError;
  }
  /** The cloud folders of the PC, the folders listed (by `<service>:<path>`), the states of references, and what was asked. */
  cloudDoc: Cloud = { roots: [], copy_max_mb: 5 };
  cloudFolders = new Map<string, CloudEntry[]>();
  cloudStates = new Map<string, CloudEntry>();
  cloudCalls: string[] = [];
  cloudError: Error | null = null;
  /** Holds the list of one folder back until it is settled (a slow drive). */
  holdCloudList = new Map<string, Promise<void>>();
  async cloud(): Promise<Cloud> {
    return this.cloudDoc;
  }
  async setCloud(change: CloudChange): Promise<Cloud> {
    this.cloudCalls.push(`set ${JSON.stringify(change)}`);
    if (this.cloudError) throw this.cloudError;
    return this.cloudDoc;
  }
  async cloudList(service: string, path: string): Promise<{ entries: CloudEntry[]; more: boolean }> {
    await this.holdCloudList.get(`${service}:${path}`);
    const entries = this.cloudFolders.get(`${service}:${path}`);
    if (!entries) throw new ApiError(404, 'no_folder', 'no such folder here');
    return { entries, more: false };
  }
  async cloudRefs(id: string): Promise<CloudEntry[]> {
    this.cloudCalls.push(`refs ${id}`);
    if (this.cloudError) throw this.cloudError;
    return [...this.cloudStates.values()];
  }
  async openCloudRef(id: string, ref: string): Promise<void> {
    this.cloudCalls.push(`open ${id} ${ref}`);
  }
  async cloudCopy(ref: string): Promise<Blob> {
    this.cloudCalls.push(`copy ${ref}`);
    if (this.cloudError) throw this.cloudError;
    return new Blob(['bytes']);
  }
  /** The places of each task the hub resolves (`code`), what was asked and what was opened (`<id> <place>`). */
  codeDocs = new Map<string, CodePlacesAnswer['places']>();
  codeAsked: string[] = [];
  codeOpened: string[] = [];
  async codePlaces(id: string): Promise<CodePlacesAnswer> {
    this.codeAsked.push(id);
    const places = this.codeDocs.get(id);
    if (!places) throw new ApiError(404, 'not_found', 'no such task');
    return { kind: 'tasks.code_places', id, places } as unknown as CodePlacesAnswer;
  }
  async openCodePlace(id: string, place: string): Promise<void> {
    this.codeOpened.push(`${id} ${place}`);
    if (this.vaultError) throw this.vaultError;
  }
  /** While set, a switch of vault is not answered yet (the page waits for the hub). */
  holdSelect: Promise<void> | null = null;
  async selectVault(name: string): Promise<void> {
    this.vaultCalls.push(`select ${name}`);
    if (this.holdSelect) await this.holdSelect;
    if (this.vaultError) throw this.vaultError;
  }
  /** What the hub says of the server of the vault, and how often it was asked. */
  vaultSyncDoc: VaultSync = { state: 'none', behind: 0, held: null, reason: null, lookedAt: null };
  vaultSyncAsked = 0;
  async vaultSync(): Promise<VaultSync> {
    this.vaultSyncAsked += 1;
    return this.vaultSyncDoc;
  }
  /** The state of the repos: what was asked (`<id>` or `<id> fresh`), and what the hub answers for an id (none: it fails). */
  statusAsked: string[] = [];
  statuses: Record<string, RepoStatus> = {};
  /** Held until resolved: the answer for the ids in it never comes (a hub whose `gh` hangs). */
  statusHang: Set<string> = new Set();
  async repoStatus(id: string, fresh: boolean): Promise<RepoStatus> {
    this.statusAsked.push(fresh ? `${id} fresh` : id);
    if (this.statusHang.has(id)) await new Promise<never>(() => undefined);
    const status = this.statuses[id];
    if (!status) throw new ApiError(502, 'failed', 'no answer');
    return status;
  }
  /** The reminders by e-mail: what was asked, and what the hub answers (an error to throw, or the mail). */
  mailAsked: { to: string; ids: string[]; lang: string; send: boolean; digest?: string }[] = [];
  mailAnswer: RemindersMail | ApiError | null = null;
  /** Held until resolved: the answer of the hub that is on its way (a test lets the page go on meanwhile). */
  mailHold: Promise<void> | null = null;
  async remindersMail(body: { to: string; ids: string[]; lang: string; send: boolean; digest?: string }): Promise<RemindersMail> {
    this.mailAsked.push(body);
    const answer = this.mailAnswer;
    if (this.mailHold) await this.mailHold;
    if (answer instanceof ApiError) throw answer;
    if (answer) return answer;
    return {
      account: true,
      sent: body.send,
      to: body.to,
      subject: `Reminders: ${body.ids.length} tasks`,
      text: body.ids.join('\n'),
      included: body.ids,
      leftOut: [],
      digest: `digest of ${body.to} ${body.ids.join(' ')}`,
    };
  }
  sent: OpsRequest[] = [];
  /** What the next write answers (an error to throw, or a result). */
  next_ops: Result | ApiError | null = null;
  /** What the writes after `next_ops` answer, one each. */
  ops_queue: (Result | ApiError)[] = [];
  previews = new Map<string, Partial<DonePreview>>();
  /** Holds the answer of every write back until it is settled (a write that is on its way). */
  holdOps: Promise<void> | null = null;
  async ops(request: OpsRequest): Promise<Result> {
    this.sent.push(request);
    if (this.holdOps) await this.holdOps;
    const answer = this.next_ops ?? this.ops_queue.shift() ?? null;
    this.next_ops = null;
    if (answer instanceof ApiError) throw answer;
    if (answer) return answer;
    return {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: request.ops.map((op, i) => ({
        n: i + 1,
        op: op.op,
        id:
          op.op === 'meeting_new'
            ? `${op.area}/made-meeting`
            : op.op === 'contact_new'
              ? (op.id ?? `${op.area}/made-contact`)
            : op.op === 'checklist_new'
              ? (op.id ?? '_list-made')
            : op.op === 'entry_add'
              ? (op.id ?? `${op.list}/made-entry`)
            : op.op === 'entry_promote'
              ? `${op.area}/made-task`
            : op.op === 'new'
            ? 'pub/created'
            : op.op === 'plan_new' || op.op === 'project_new'
              ? `${op.area}/made-${op.op === 'plan_new' ? 'plan' : 'project'}`
              : op.op === 'view_save'
                ? (op.id ?? `${op.area}/made-view`)
                : 'id' in op
                  ? op.id
                  : undefined,
        ok: true,
        outcome:
          op.op === 'new' || op.op === 'plan_new' || op.op === 'project_new' || op.op === 'meeting_new' || op.op === 'contact_new' || (op.op === 'view_save' && op.id === undefined)
            ? request.dry_run
              ? 'would_create'
              : 'created'
            : op.op === 'view_delete' || op.op === 'contact_delete'
              ? 'deleted'
              : 'changed',
        changed_ids: [],
        ...(op.op === 'set'
          ? { inverse: { op: 'set', id: op.id, patch: { status: 'open' }, if_match: 'e2' } }
          : {}),
        // A contact, as the engine answers: made is taken back by deleting it, changed by the old values, deleted by making it again.
        ...(op.op === 'contact_new' ? { inverse: { op: 'contact_delete', id: op.id ?? `${op.area}/made-contact`, if_match: 'c-made' } } : {}),
        ...(op.op === 'contact_set' ? { inverse: { op: 'contact_set', id: op.id, patch: { role: 'Before' }, if_match: 'c-after' } } : {}),
        ...(op.op === 'contact_delete'
          ? { inverse: { op: 'contact_new', id: op.id, name: 'Gone Person', fields: { emails: ['gone@example.org'] }, body: '\n## Notes\nkept\n' } }
          : {}),
        // A calendar entry, as the engine answers: changed by its old fields, added by removing it, removed by adding it again.
        ...(op.op === 'time_set' ? { inverse: { op: 'time_set', id: op.id, patch: { start: '09:00', end: '10:00' }, if_match: 't-after' } } : {}),
        ...(op.op === 'time_add' ? { inverse: { op: 'time_remove', id: `${op.area}/${op.date}#1`, if_match: 't-added' } } : {}),
        ...(op.op === 'time_remove'
          ? { inverse: { op: 'time_add', id: op.id.split('#')[0], entry: { start: '09:00', end: '10:00', type: 'work' }, if_match: 't-left' } }
          : {}),
        // A view made is taken back by deleting it; a view changed or deleted by saving the old one (as the engine does).
        ...(op.op === 'view_save' && op.id === undefined
          ? { inverse: { op: 'view_delete', id: `${op.area}/made-view`, if_match: 'v-made' } }
          : {}),
        ...(op.op === 'view_save' && op.id !== undefined
          ? { inverse: { op: 'view_save', id: op.id, view: { title: 'Before', display: 'list', group_by: 'status' }, if_match: 'v-after' } }
          : {}),
        ...(op.op === 'view_delete'
          ? { inverse: { op: 'view_save', id: op.id, view: { title: 'Gone', display: 'columns', group_by: 'tags' } } }
          : {}),
      })),
    } as unknown as Result;
  }
  /** The previews asked for, with the name each was asked under. */
  previewsAsked: { id: string; by: string }[] = [];
  /** What a preview is refused with. */
  previewError: Error | null = null;
  async donePreview(id: string, by = ''): Promise<DonePreview> {
    this.previewsAsked.push({ id, by });
    if (this.previewError) throw this.previewError;
    return { kind: 'tasks.donepreview', id, to: 'DONE/x.md', confirm: 'tok', ...this.previews.get(id) } as DonePreview;
  }
}

/** Answer the question of an export (`App.exportAsk`) as its dialog does: everything, or only what is released. */
export async function answerExport(app: App, what: 'all' | 'some'): Promise<void> {
  const ask = app.takeExportAsk();
  if (!ask) throw new Error('the export asked nothing');
  await ask.go(new Set(what === 'all' ? ask.areas.map((a) => a.name) : []));
}

export function make(
  overrides: {
    token?: string;
    cached?: CachedList | null;
    prefs?: Map<string, string>;
    /** Keep what belongs to a vault per vault of the hub, as the page of the hub does (hubPrefs.ts). */
    perVault?: boolean;
    now?: number;
    mode?: 'web';
    readOnly?: boolean;
    readOnlyWords?: Env['readOnlyWords'];
    openWindow?: (route: string) => boolean;
    askSession?: (onLate?: (token: string) => void) => Promise<string | null>;
    visible?: () => boolean;
    hasFocus?: () => boolean;
    notify?: Env['notify'];
    chooseFolder?: () => void;
    folderVaults?: Env['folderVaults'];
    timeSuppliers?: Env['timeSuppliers'];
    fetchFn?: typeof fetch;
    work?: Env['work'];
    sleep?: (ms: number) => Promise<void>;
  } = {},
) {
  const prefs = overrides.prefs ?? new Map<string, string>();
  const hub = new FakeHub();
  const saved: CachedList[] = [];
  let cleared = 0;
  let reloads = 0;
  const files: { name: string; text: string; type: string }[] = [];
  const copied: string[] = [];
  /** What went to the clipboard as rich text or written out (`out.copyAs`). */
  const copiedAs: CopyPayload[] = [];
  const printed: PrintSheet[] = [];
  const cache: ListStore = {
    load: async () => overrides.cached ?? null,
    save: async (l) => void saved.push(l),
    clear: async () => void (cleared += 1),
  };
  const session = new Map<string, string>();
  if (overrides.token) session.set('tasks-desktop.session', overrides.token);
  const store = {
    getItem: (k: string) => prefs.get(k) ?? null,
    setItem: (k: string, v: string) => void prefs.set(k, v),
    removeItem: (k: string) => void prefs.delete(k),
  };
  const hubPrefs = overrides.perVault ? new HubPrefs(store) : null;
  const env: Env = {
    hub: hub as unknown as Hub,
    cache,
    session: {
      getItem: (k) => session.get(k) ?? null,
      setItem: (k, v) => void session.set(k, v),
      removeItem: (k) => void session.delete(k),
    },
    prefs: hubPrefs ?? store,
    ...(hubPrefs ? { vaultScope: hubPrefs } : {}),
    preferredLanguages: ['de'],
    now: () => overrides.now ?? 1000,
    // The stream is not under test here: it is refused, and the loop stops
    // because the test stops the app.
    fetchFn: overrides.fetchFn ?? ((async () => new Response('', { status: 503 })) as typeof fetch),
    sleep:
      overrides.sleep ??
      (async () => {
        await new Promise((r) => setTimeout(r, 1));
      }),
    reload: () => void (reloads += 1),
    ...(overrides.mode ? { mode: overrides.mode } : {}),
    ...(overrides.readOnly ? { readOnly: true } : {}),
    ...(overrides.readOnlyWords ? { readOnlyWords: overrides.readOnlyWords } : {}),
    ...(overrides.openWindow ? { openWindow: overrides.openWindow } : {}),
    ...(overrides.work ? { work: overrides.work } : {}),
    ...(overrides.askSession ? { askSession: overrides.askSession } : {}),
    ...(overrides.visible ? { visible: overrides.visible } : {}),
    ...(overrides.hasFocus ? { hasFocus: overrides.hasFocus } : {}),
    ...(overrides.notify ? { notify: overrides.notify } : {}),
    ...(overrides.chooseFolder ? { chooseFolder: overrides.chooseFolder } : {}),
    ...(overrides.folderVaults ? { folderVaults: overrides.folderVaults } : {}),
    ...(overrides.timeSuppliers ? { timeSuppliers: overrides.timeSuppliers } : {}),
    out: {
      save: (name, text, type) => {
        files.push({ name, text, type });
        return true;
      },
      copy: async (text) => {
        copied.push(text);
        return true;
      },
      copyAs: async (payload) => {
        copiedAs.push(payload);
        return 'copied';
      },
      print: (sheet) => {
        printed.push(sheet);
        return true;
      },
    },
  };
  const app = new App(env);
  // A clock that stands still stands on its day too: `today` is read from the machine's clock at the start, and a test
  // that says when it is must not depend on the day it runs (it went red after midnight).
  if (overrides.now !== undefined) app.today = localToday(new Date(overrides.now));
  return { app, hub, saved, session, prefs, files, copied, copiedAs, printed, cleared: () => cleared, reloads: () => reloads };
}
