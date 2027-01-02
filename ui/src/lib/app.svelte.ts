/// <reference types="vite/client" />
// The state of the page and what keeps it true: pairing, the held list, the
// event stream and the detail of the selected task.

import { untrack } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { Snippet } from 'svelte';
import type { ChapterDraft } from './chapterDraft.svelte';
import { chapterDraftKey, chapterDraftPlace } from './chapterDraftKey';
import type { EngineVars } from './engineVars';
import { FolderRefused, type LinkPlace, type Reading, type Viewer } from './reading';
import type { AccountSettings, MailAccount } from './mailAccount';
import type { CalendarOrder, CalendarsState, ForeignRead } from './foreignCalendars';
import type { TimeCalendar, TimeExportOrder, TimeExportState } from './timeExport';
import type { TimeFeedOrder, TimeFeedState } from './timeFeed';
import { RESTART_ENGINE, type HubControl } from './hubControl';
import { parseMarker, type VaultMarker } from './marker';
import type { CopyFormat, CopyPayload, CopyResult } from 'appkit-ui/copy';
import { readCopyFormat } from './copyAs';
import type { Fetched, TimeQuery, TimeSupplier, TimeSuppliers } from '../web/suppliers';
import { signOut } from 'appkit-ui/signout';
import {
  type MoveCheck,
  type TagEdit,
  bulkMoveOps,
  bulkSetOps,
  followMoves,
  markAll,
  moveChecks,
  moveOrder,
  moveUndo,
  pruneMarks,
  carryVersions,
  packetsOf,
  rangeOf,
  toggleMark,
  unmarkAll,
} from './bulk';
import {
  badPhaseOf,
  planOp,
  targetTaskOp,
  targetTitle,
  type PlanForm,
  type PlanKind,
  type PlanPreview,
} from './planwizard';
import { addOps, type AddTarget } from './picker';
import { connectOp, edgeOp, parseGraphOrder, phaseOp, type DepEdge, type EdgeAction, type EdgeKind, type GraphOrder } from './depGraph';
import { COLUMNS, columnsOf, isColumn, neighbourColumn, placeNear, stepInGroup, type Column, type Move } from './board';
import { ApiError, offersLocal, type ActivityQuery, type AgentKind, type AgentTab, type AiDesktop, type BoardRequest, type BoardSaved, type CheckAll, type PromoteAcross, type PromoteTargets, type SheetRunState, type GithubRoute, type Hello, type Hub, type HubArea, type HubAreas, type SearchResult, type VaultList } from './api';
import { cacheableClass, cacheableList, type CachedList, type ListStore } from './cache';
import type {
  Activity,
  ReportDocument,
  ReportNamedByDocument,
  RuleDocument,
  Reports,
  ContactDocument,
  ContactEntry,
  DonePreview,
  Estimate,
  Finished,
  Machines,
  History,
  Links,
  MeetingDocument,
  MeetingEntry,
  Meetings,
  MovePlan,
  Next,
  ChaptersDocument,
  PathDocument,
  TaskTree,
  Paths,
  Competences,
  Decisions,
  LearnEvidence,
  LearnQuestions,
  LearnHistory,
  LearnNext,
  LearnNotes,
  PathEntry,
  PlanCompare,
  PlanHistory,
  ReleaseState,
  Result, ResultEntry,
  Snapshot,
  TaskDocument,
  TaskEntry,
  TimeEntries,
  TimeByPath,
  Milestones,
  MilestoneDocument,
  TimeStats,
  TimeTypes,
  TimeEntryItem,
  TimeImportReport,
  View as SavedView,
  ViewSelect,
  Waits,
  WorkOrder,
} from './contract';
import { ClaimsFresh } from './claimsFresh.svelte';
import { entryOf, patchOf, type TimeEntryForm, type TimeNear, type TimeOrigin } from './timeEntries';
import { bookOf, FALLBACK_BOOK, isStudy, type TimeBook } from './timeTypes';
import { expandAreas, isAreaGroup, NO_AREA, type AreaGroupInfo } from './areaGroups';
import type { AssetAnswer, AssetOwner, ReportFileAnswer, FinishedQuery, LearnEvidenceQuery, LearnHistoryQuery, LearnNextQuery, LearnNotesQuery, LearnQuestionsQuery, Op } from './api';
import { adoptOps, followUpOp, runAnswer, type Answer, type AnswerKind } from './agentAnswer';
import { agentDashboardUrl } from './agentDashboard';

/** The way back of a write followed by that of the earlier write it completes (`undoAfter`): one Undo, the later first. */
function joinUndo(own: Op[] | undefined, after: Op[] | undefined): Op[] | undefined {
  if (after === undefined || after.length === 0) return own;
  return [...(own ?? []), ...after];
}

/** The note an inverse of `node_set` carries (capability `node_note`), as a part of the operation; none: `{}`. */
function noteOf(inv: object): { note?: string } {
  const note = (inv as { note?: unknown }).note;
  return typeof note === 'string' ? { note } : {};
}

/** What the dialog "Answer of the agent" shows. */
export interface AnswerView {
  id: string;
  area: string;
  title: string;
  kind: AnswerKind;
  phase: 'waiting' | 'confirm' | 'shown' | 'failed' | 'adopted';
  job?: string;
  answer?: Answer;
  why?: string;
  /** The id of the follow-up task once it is made. */
  followUpMade?: string;
}
import { indexOfLinks, touchedAreas } from './cross';
import { AreaPins, pinnedThing, pinOf, type PinKind } from './areaPins.svelte';
import { areaOf } from './shellAreas';
import { markHidden } from './text';
import { planProjects, projectOfTask, projectsOf, type ClosePreview, type Project } from './projects';
import { parseCompareSort, serializeCompareSort, type CompareSort } from './planCompare';
import { cleanClaimName, agentNews, asClaimant, claimClass, claimStep, shownStatus, validClaim, type AgentNews } from './claims';

/** How the plan view draws: the stages or the graph of a plan, or the plans compared. */
export type PlanDisplay = 'stages' | 'graph' | 'compare';
import type { Period as DecisionPeriod } from './decisions';
import { CI_OPEN, parsePrefs, type Prefs as FinishedPrefs } from './finished';
import { machineQuery, parseMachineChoice } from './machineChoice';
import { labelFor, parseLabels, serializeLabels, withLabel, type MachineLabels } from './machineLabels';
import { finishedItemOf } from './finishedRead';
import { groupedByArea } from './areaBands';
import { kindOfFile, type AssetKind, type Taken } from './capture';
import { activeFilters, applyFilter, areaCounts, fieldValues, filterOfText, filterText, filterVaultOf, freshFilter, moveSelection, NONE as NO_VALUE, parseFilter, serializeFilter, type FieldKey, type Filter } from './filter';
import type { VaultScope } from './hubPrefs';
import { chipLabel } from './filter-chips';
import { inboxOf, triageKey } from './inbox';
import type { Finding } from './check';
import { CheckState } from './state/check.svelte';
import { changesOf, failedIdsOf, MATRIX_MAX, matrixIds, type Draft } from './estimate';
import { parseDateFormat, showDate, type DateFormat } from './dateFormat';
import { MatrixState } from './state/matrix.svelte';
import { bumped, parseFrecency, type Frecency } from 'appkit-ui/palette';
import { AboutState, type AboutDialog } from './state/about.svelte';
import type { About } from './about';
import { ConflictsState } from './state/conflicts.svelte';
import { VaultsState } from './state/vaults.svelte';
import { SetupState } from './state/setup.svelte';
import { ViewsState } from './state/views.svelte';
import { emptySelect, filterOfSelect, groupTitle, isViewField, type ViewForm } from './views';
import { touchesRefusal } from './touches';
import { viewMenuItems } from './viewMenu';
import type { MenuItem } from 'appkit-ui/menu';
import { cellDropOps, cellsOf, dropOps, groupsOf, NONE, type Cell, type Derived, type Drop, type Grouping } from './groups';
import { TodayState } from './state/today.svelte';
import { GraphState } from './state/graph.svelte';
import { VaultSyncState } from './state/vaultSync.svelte';
import { ReposState } from './state/repos.svelte';
import { holdsDay, type DailyPrefs, type Period } from './daily';
import { parseConflictMode, type ConflictMode } from 'appkit-ui/conflicts';
import type { CountKey, CountView } from './counts';
import { parseStatsPrefs, type StatDim, type StatSort } from './stats';
import { defaultActivityPrefs, parseActivityPrefs, type ActivityPrefs } from './statsActivity';
import { defaultHistoryPrefs, isDefaultHistory, parseHistoryPrefs, type DayChoice, type HistoryMetric, type HistoryPrefs } from './statsHistory';
import { defaultTilePrefs, isDefaultTiles, parseTilePrefs, type TilePrefs } from './statsTiles';
import { conflictsOf, conflictsOfRequest, retryOp, type Conflict } from './conflicts';
import { browserStreamShare, Preferences, StreamSession } from 'appkit-ui/session';
import type { SseMessage } from 'appkit-ui/sse';
import { labelOf, langSwitcher, LANGS, loadHints, translate, type Key, type Lang } from './i18n';
import { csvSeparatorFor, EXPORT_FILES, exportFileName, rowsText, sheetOf, type ExportFormat, type ExportRow, type PrintSheet, type ViewTables } from './export';
import {
  AS_THEY_ARE,
  boardRows,
  cellRows,
  groupRows,
  mayLeave,
  NO_AREAS,
  onlyMarked,
  relabel,
  stageRows,
  taskCount,
  withoutPlansOf,
  type ExportAsk,
  type GroupWords,
} from './viewExport';
import { chosenPlan, stagesOf } from './plan';
import { applyOrder, orderOf, parseSort, type SortWord } from './sort';
import { DEFAULTS_KEY, FACTORY_DEFAULTS, parseDefaults, serializeDefaults, startChoice, startView, type Defaults } from './defaults';
import { fromEngineList, type EngineList } from './engineLists';
import { DEFAULT_RANGES, rangesOf, type Ranges } from './fields';
import { sameField, type FieldValue } from './drafts';
import { draftChoices, runDraft, type DraftChoices, type DraftOutcome } from './suggestFields';
import { fillOfFinding, readIntent, type IntentOutcome } from './intent';
import { createDrafts, runSplit, type DraftResult, type Split, type SplitOutcome } from './split';
import {
  activeList as activeListOf,
  cleanName,
  filterOfList,
  makeList,
  parseListMemory,
  serializeListMemory,
  vaultKey,
  withList,
  withoutList,
  type ListMemory,
  type NamedList,
} from './lists';
import { KeptChoice } from './keptChoice.svelte';
import { parseRange, serializeRange, type Range as BriefRange } from './brief';
import { LEARNING, learningIds, withoutLearning } from './learning';
import { localToday } from './remind';
import type { ContactForm } from './contacts';
import {
  MEETINGS_EVER,
  MEETING_PAGES,
  type MeetingWindow,
  emptyMeetingForm,
  formOfProposal,
  meetingNewOp,
  participantsHeading,
  participantsText,
  REVIEW_DAYS,
  toReview,
  wallTime,
  type MeetingForm,
  type MeetingPreview,
  type MeetingFill,
} from './meetings';
import {
  DEFAULT_SHORTCUTS,
  MINUTES_SHORTCUTS_KEY,
  draftsOf,
  minutesDraftsKey,
  takeOverDrafts,
  parseShortcuts,
  type MinutesDraft,
  type Shortcuts,
} from './minutes';
import { namedTitles, noticesDue, parseTold, stringifyTold, type NoticePermission, type Notifier } from './deskNotice';
import { parseCalendarPrefs, type TaskCalendarPrefs } from './taskCalendar';
import type { Work } from './work.svelte';
import { worktimeSpan, type WorktimeSpan } from './worktime';
import { DEFAULT_TIMELINE_PREFS, parseTimelinePrefs, type TimelinePrefs } from './timeline';
import { reminderRows, type RemindersMail } from './reminders';
import { DEFAULT_ROW_ACTIONS, parseRowActions, serializeRowActions, type RowActionPrefs } from './rowActions';
import {
  DEFAULT_CATEGORY_ICON_PREFS,
  categoryIconsOf,
  parseCategoryIcons,
  serializeCategoryIcons,
  type CategoryIconPrefs,
} from './icons';
import type { RepoStatus } from './repoStatus';
import { tagTargets } from './tagging';
import { COLUMN_KEYS, defaultColumns, parseColumns, serializeColumns, type ListColumns } from './columns';
import { emptyFolds, foldOf, parseFolds, serializeFolds, type FoldMemory, type Folds, type FoldView } from './fold';
import { parseSizes, serializeSizes, withSize, type Size, type Sizes } from './sizes';
import { pathRoute, ROUTED_VIEWS, taskRoute, viewRoute } from './route';
import { learnFallback } from './learnViews';
import { routinesStarted } from './routine';
import { cardRoute, parseCardFolds, withCardFolded, type CardRoute, type StatsCard } from './statsCards';
import { cardsOf, isStatsView } from './statsViews';
import { draftOp, tooLarge as tooLargeDraft } from './pathDraft';
import { DETAIL_SECTIONS, isTyped, parseFolded, parseTaskPlace, type DetailSectionId, type DetailTexts, type TaskPlace } from './detailPlace';

/** The views an open task stays docked in when the person goes from one to another. */
const DOCKED_VIEWS: ReadonlySet<View> = new Set<View>(['list', 'board', 'views']);
/** No task: the learning tasks that are hidden while none is. */
const NO_IDS: ReadonlySet<string> = new Set();
/** The categories the next task is asked without (`App.nextWithout`): one list each, so that they compare by identity. */
const NO_CATEGORIES: readonly string[] = [];
const WITHOUT_LEARNING: readonly string[] = [LEARNING];

/** The named lists of every vault this browser knows (a filter and an order under a name). */
const savedLists = new KeptChoice<ListMemory>('tasks-desktop.lists', parseListMemory, serializeListMemory);

/** The longest line of the notes the engine takes (`append_note`), in characters. */
const NOTE_MAX = 1000;
/** The look at a followed run while the tab is shown, and the wait of a hidden tab between two checks of `visible`. */
const RUN_POLL_MS = 1000;
const RUN_HIDDEN_MS = 30_000;

export type Phase = 'starting' | 'needs_pairing' | 'offline' | 'unavailable' | 'ready';
export type Connection = 'live' | 'reconnecting' | 'offline';
export type View = 'today' | 'list' | 'board' | 'plan' | 'workorder' | 'inbox' | 'abnahme' | 'decisions' | 'cross' | 'tree' | 'meetings' | 'contacts' | 'lists' | 'calendar' | 'taskcalendar' | 'timeline' | 'worktime' | 'reminders' | 'stats' | 'statsareas' | 'statshistory' | 'statsfigures' | 'machines' | 'done' | 'views' | 'repos' | 'repostatus' | 'paths' | 'pathmap' | 'competences' | 'badges' | 'rewards' | 'evidence' | 'learn' | 'learnnext' | 'learncards' | 'learnstats' | 'learntime' | 'learnnotes' | 'reports' | 'references' | 'lookup' | 'brief';
export type Theme = 'auto' | 'light' | 'dark';
/** The blocks of the Today view that a person may hide. */
export { ORDERED_TILES, TILES, type OrderedTile, type Tile } from './tiles-list';
import { OptionsState } from './state/options.svelte';
import { TILES as TODAY_TILES, type OrderedTile, type Tile } from './tiles-list';

/** The views whose layout can be put back as it came (Defaults ...). */
export const LAYOUT_VIEWS = ['list', 'plan', 'stats', 'today'] as const;
/** The views besides the statistics that carry the foldable filter bar of the list (`ViewFilter`). */
export const FILTER_VIEWS = ['plan', 'calendar', 'taskcalendar', 'timeline'] as const;
export type FilterView = (typeof FILTER_VIEWS)[number];

/** The views whose filter bar was left unfolded, as stored; anything else in the value is dropped. */
export function parseFilterViews(raw: string | null): FilterView[] {
  if (raw === null) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? FILTER_VIEWS.filter((name) => v.includes(name)) : [];
  } catch {
    return [];
  }
}

export type LayoutView = (typeof LAYOUT_VIEWS)[number];

/** What a new task is filled with when the capture form opens from a plan or a project (fields of the engine's `new`). */
export type CaptureFill = {
  plan?: string;
  phase?: string;
  project?: string;
  /** From a finding another app handed over (`lib/intent.ts`): shown in the form like typed values, and as editable. */
  kind?: string;
  tags?: string;
  refs?: string;
  links?: string;
  summary?: string;
  context?: string;
};

/** The choices for how long a message at the bottom of the page stays, in seconds; 0: until it is closed. */
export const TOAST_HIDE_CHOICES = [0, 3, 5, 10, 20, 60] as const;
/** A message goes away after this many seconds unless the person chose otherwise. */
export const TOAST_HIDE_DEFAULT = 5;

/** How close the rows of the lists stand (`--row-pad-y` of app.css, by `data-density` on the root). */
export const DENSITIES = ['compact', 'normal', 'roomy'] as const;
export type Density = (typeof DENSITIES)[number];

/** The kept choice of `density`: one of `DENSITIES`, else normal. */
export function parseDensity(text: string | null): Density {
  return (DENSITIES as readonly (string | null)[]).includes(text) ? (text as Density) : 'normal';
}

/** The kept choice of `toastHide`: one of `TOAST_HIDE_CHOICES`, else the default. */
export function parseToastHide(text: string | null): number {
  if (text === null || text.trim() === '') return TOAST_HIDE_DEFAULT;
  const n = Number(text);
  return (TOAST_HIDE_CHOICES as readonly number[]).includes(n) ? n : TOAST_HIDE_DEFAULT;
}

/** The fields of an entry of a checklist that were not saved, the version they stood on and what was saved there. */
export interface ChecklistDraft {
  title: string;
  tags: string;
  text: string;
  base: string;
  stored: { title: string; tags: string; text: string };
}

/** Where the writes of an entry that left the page ended: an entry hung in again goes on from there. */
export interface ChecklistHandover {
  base: string;
  stored: { title: string; tags: string; text: string };
  /** Versions its writes went over. */
  passed: string[];
  autosave: 'idle' | 'saving' | 'saved' | 'conflict' | 'failed';
  told: boolean;
  reason: string;
  /** A write whose outcome is not known: what it sent. */
  maybe: { sentOn: string; values: { title: string; tags: string; text: string } } | null;
}

/** An entry of a checklist that left the page while its writes were on their way: what was typed, and their end. */
export interface ChecklistLeaving {
  title: string;
  tags: string;
  text: string;
  done: Promise<ChecklistHandover>;
  /** An entry shown again and opened took it over: that one judges what the writes met (a conflict says itself there). */
  taken?: boolean;
}

/** What the last write did, in one line; `undo` is the way back, when there is one. */
export interface Toast {
  kind: 'ok' | 'error';
  text: string;
  undo?: Op[];
}

/** A message as the history of the messages keeps it: what it said and when, without its way back. */
export interface LoggedMessage {
  /** When it was shown (ms since the epoch). */
  at: number;
  kind: Toast['kind'];
  text: string;
}

/**
 * Whether a finish has nothing beside the file that the toast could not take back (`inverseOf`): no plan or project
 * it closes, no steps it ticks, no round of a routine it starts or ends, no routine waiting for it (`repeat_after`) that
 * it starts. Only such a finish goes without the question. `routinesKnown`: the engine names the routines it starts
 * (`starts_routines`, capability `done_preview_routines`); an engine without it may start one unseen, so every finish
 * asks there.
 */
export function quietFinish(preview: DonePreview, { routinesKnown }: { routinesKnown: boolean }): boolean {
  return (
    routinesKnown &&
    (preview.starts_routines?.length ?? 0) === 0 &&
    !preview.closes_plan &&
    !preview.closes_project &&
    (preview.steps_ticked ?? 0) === 0 &&
    !preview.ends_routine &&
    !preview.next_round
  );
}

/** How many messages the history keeps, the newest first. */
export const MESSAGE_LOG_SIZE = 20;

export type Detail =
  | { state: 'none' }
  | { state: 'loading'; id: string }
  | { state: 'ok'; id: string; doc: TaskDocument }
  | { state: 'failed'; id: string };

/** A vault of the web variant: a folder used before. `active`: the one the page reads. */
export interface FolderVault {
  id: string;
  name: string;
  active: boolean;
  access: 'granted' | 'prompt' | 'denied' | 'gone';
}

/** What the page needs from its surroundings. */
export interface Env {
  hub: Hub;
  cache: ListStore;
  /** Per-tab storage for the session token. */
  session: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** Per-browser storage for language and theme. */
  prefs: Pick<Storage, 'getItem' | 'setItem'>;
  /** Where `prefs` keep what belongs to a vault per vault of the hub (hubPrefs.ts): told which one it reads. */
  vaultScope?: VaultScope;
  preferredLanguages: readonly string[];
  now(): number;
  fetchFn: typeof fetch;
  /** What is under way in the background, for the status bar: it watches `fetchFn` (work.svelte.ts). */
  work?: Work;
  /** Wait; replaced in tests. */
  sleep(ms: number): Promise<void>;
  /**
   * Load the page again; `elsewhere`: for another vault, so without the place in the address, which is one of the vault
   * that is left. Replaced in tests.
   */
  reload?(elsewhere?: boolean): void;
  /**
   * Go back to the way in, where another folder is chosen (the web variant: it reads one folder and has no hub with a
   * list of vaults). Left out where the hub manages the vaults.
   */
  chooseFolder?(): void;
  /**
   * The vaults of the web variant: the folders used before, of which one is read (web/vault-switch.ts). `select` asks
   * the browser for the folder inside the click when it dropped the access, and loads the page again with it. Left out
   * where the hub manages the vaults.
   */
  /**
   * The other pages from disk that supply calendar entries (web/suppliers.ts, the channel of the hand-over). Left out
   * where there is no such channel (the hub serves the page from its own origin).
   */
  timeSuppliers?: TimeSuppliers;
  folderVaults?: {
    list(): Promise<FolderVault[]>;
    select(id: string): Promise<'switched' | 'same' | 'denied' | 'gone' | 'busy'>;
  };
  /**
   * The snapshots of the test sheets where there is no hub: the person gives the folder of the plugin checkouts.
   * Left out where the hub reads them.
   */
  snapshots?: { read(name: string): Promise<string>; choose(): Promise<boolean> };
  /** `web`: the page is the web variant (`main.web.ts`), with no hub and nothing of the machine. The hub's page leaves it out. */
  mode?: 'web';
  /**
   * The vault is shown, not written: the browser gave the folder through an input (Firefox, Safari), which has no way
   * back to the files. The page says so and every change is refused with that reason.
   */
  readOnly?: boolean;
  /** With `readOnly`, where the browser is not the reason: the sentence of the status and the one of a refused change. */
  readOnlyWords?: (lang: Lang) => { banner: string; refused: string };
  /**
   * Open the page again in a window of its own, at the fragment `route` (route.ts); false when the browser refused
   * (a blocked popup). Left out where the page cannot open windows: a task then cannot be detached.
   */
  openWindow?(route: string): boolean;
  /**
   * Ask the open tabs of the page for their session (appkit-ui/handoff): a tab the browser opened from a link has none
   * of its own. The token, or null when no tab answered. Left out where there is no hub (the web variant).
   */
  askSession?(onLate?: (token: string) => void): Promise<string | null>;
  /**
   * Whether the tab is shown (`document.visibilityState`): a hidden tab asks no hub that does not answer. Left out: shown.
   */
  visible?(): boolean;
  /** Whether the window has the focus now (`document.hasFocus`): no focus event is to come. Left out: it has not. */
  hasFocus?(): boolean;
  /** The system notice for a reminder that came due (`lib/deskNotice.ts`). Left out where the browser has none. */
  notify?: Notifier;
  /** The ways out of the page for an export: a file the browser saves, the clipboard, the printer. Replaced in tests. */
  out: {
    save(name: string, text: string, type: string): boolean;
    copy(text: string): Promise<boolean>;
    /** A text with its rich text beside it (`appkit-ui/copy`): `copied`, `text` (only the text went) or `failed`. */
    copyAs(payload: CopyPayload): Promise<CopyResult>;
    print(sheet: PrintSheet): boolean;
    /** The sheet as a picture; only where the policy of the page allows it to be drawn (the web variant). */
    png?: (sheet: PrintSheet, name: string) => Promise<'saved' | 'too_long' | 'failed'>;
  };
}

/** Where the tab keeps its session (the open tabs hand it to a new one from here, main.ts). */
export const TOKEN_KEY = 'tasks-desktop.session';
/** Where this browser keeps how a text is copied (`App.copyFormat`). */
const COPY_FORMAT_KEY = 'tasks-desktop.copy-format';
/** A pairing code the hub turned away for too many attempts (429) is still good: it is traded again a few times. */
export const EXCHANGE_RETRIES = 3;
const EXCHANGE_RETRY_MS = 3000;
/**
 * How long the page waits between two questions to a hub that does not answer (`App.watchHub`), at first; each further
 * miss doubles it, up to `HUB_PROBE_MAX_MS`. The focus of the window asks at once.
 */
export const HUB_PROBE_MS = 3000;
export const HUB_PROBE_MAX_MS = 30_000;
/** How long a pairing code offered to a page that still believed in its old hub is kept (a code lives a minute). */
const LATE_CODE_MS = 60_000;
/** Where the hub of the page is (`App.hubState`). */
export type HubState = 'here' | 'gone' | 'replaced';
/** The saved view that was open last (its id). */
const OPEN_VIEW_KEY = 'tasks-desktop.view-open';
/** Where the setting "Icons of the categories" is kept in this browser (lib/icons.ts). */
const CATEGORY_ICONS_KEY = 'tasks-desktop.category-icons';
/** The key the palette remembers a choice of a saved view under (`view.<id>` of `paletteActions`, as an action). */
const VIEW_ACTION = 'action:view.';

/** The area of an id `<area>/<slug>`, or undefined when it has none. */
function areaOfId(id: string): string | undefined {
  const at = id.indexOf('/');
  return at > 0 ? id.slice(0, at) : undefined;
}

const LIST_FOLDS_KEY = 'tasks-desktop.list-folds';
/** The views a kept text names; what is no view (an older page, a broken value) is left out. */
const foldedLists = (text: string | null | undefined): View[] => ROUTED_VIEWS.filter((v) => (text ?? '').split(',').includes(v));

/** A promise that gives up after `ms` and says `null`. */
function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/** Where this browser keeps the meetings put away from the tile Follow-up, and how many it keeps. */
const REVIEW_DISMISSED_KEY = 'tasks-desktop.review-dismissed';
const REVIEW_KEEP = 200;

function safe<T>(work: () => T): T | null {
  try {
    return work();
  } catch {
    return null;
  }
}

/** The remembered hidden blocks; anything that is not a known block is dropped. */
/** How many reads that began after a batch of moves may still bring the list of before the move (see `#arriving`). */
const LATE_READS = 3;

/** The words of lib.nvim for a clipboard without an image (the engine has no code of its own for it). */
export function clipboardHoldsNoImage(message: string): boolean {
  return /no image in the clipboard|holds no png image/i.test(message);
}

/** What the hub's refusal of an upload says in words, by its code (a `Map`: a code is data, never a property name). */
const UPLOAD_REFUSALS = new Map<string, string>([
  ['disk_full', 'attach.disk_full'],
  ['too_large', 'attach.too_large'],
  ['unsupported_type', 'attach.unsupported_type'],
  ['bad_name', 'attach.bad_name'],
  ['upload_busy', 'attach.busy'],
]);

/** A window that gets the focus reads the start at login again at most this often (it can change in hub-desktop). */
const AUTOSTART_EVERY_MS = 30_000;
/** How often the first list is asked again when the hub ended the request for its time while it read on (`isSlowRead`). */
export const FIRST_READ_RETRIES = 3;

/** The hub ended the request for its time (408 of the guard) or the engine for its own (504): not a hub that is gone. */
function isSlowRead(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 408 || error.status === 504);
}
/** The same list is written to the browser's cache again at most this often (`keepList`). */
const KEEP_AGAIN_MS = 5 * 60_000;
/** A failed first read of ai-desktop is asked again after 1 s, 2 s and 4 s, then at the next focus of the window. */
const AI_DESKTOP_RETRIES = 3;
const AI_DESKTOP_RETRY_MS = 1_000;

export class App {
  phase = $state<Phase>('starting');
  /** The last pairing code was refused (spent or older than its minute): the page says so and what to do. */
  pairRefused = $state(false);
  /** The hub turned the code away for too many attempts and the tab has no session: it did not look at the code. */
  pairLimited = $state(false);
  /** A code that arrived while the page was still starting: the pending start trades it. */
  private pendingCode: string | null = null;
  /** The session an open tab answered with while `start` still waited for the hub (`takeLateSession`). */
  private lateSession: string | null = null;
  problem = $state<string | null>(null);
  view = $state<View>('today');
  /** What the person chose for the whole page (the kit's `Preferences`): the language, the theme, the single keys. */
  readonly prefs: Preferences<Lang>;
  /** The connection to the hub, and the event stream (the kit's `StreamSession`). */
  readonly stream = new StreamSession();
  // The explanations of the popups come after the first paint (`loadHints`): `lang` reads this count, so every word
  // drawn is drawn once more when they are there.
  private hints = $state(0);
  get lang(): Lang {
    void this.hints;
    return this.prefs.lang;
  }
  /** Load the explanations of the language shown; a failed load tries again on the next call (online, back to the tab). */
  loadHints(): void {
    void loadHints(this.prefs.lang).then(() => (this.hints += 1), () => undefined);
  }
  get theme(): Theme {
    return this.prefs.theme;
  }
  /** Single-key shortcuts; a person with assistive software may turn them off. */
  get shortcuts(): boolean {
    return this.prefs.shortcuts;
  }
  get connection(): Connection {
    return this.stream.connection;
  }
  set connection(value: Connection) {
    this.stream.connection = value;
  }
  #filter = $state<Filter>(freshFilter());
  /** What is chosen to see. It is remembered (not the search words), so it outlives a reload. */
  get filter(): Filter {
    return this.#filter;
  }
  set filter(value: Filter) {
    const before = serializeFilter(this.#filter, this.#filterVault);
    this.#filter = value;
    // The filter belongs to the vault it was made in (its areas, tags and plans); while the hub has not named its
    // vault yet, the one the memory names is kept.
    if (typeof this.#hubVault === 'string') this.#filterVault = this.#hubVault;
    // The search words are not remembered: typing in the box writes nothing.
    const text = serializeFilter(value, this.#filterVault);
    if (text !== before) safe(() => this.env.prefs.setItem('tasks-desktop.filter', text));
  }
  /** The vault the remembered filter was made in (see `filterVaultOf`). */
  #filterVault: string | null | undefined = undefined;
  /** The vault the hub named last: `undefined` not asked yet (or not answered), `null` a hub that has no list of vaults. */
  #hubVault: string | null | undefined = undefined;
  /** How the start page is laid out and what was chosen there (its own state: `state/today.svelte.ts`). */
  readonly todayState: TodayState;
  /** The saved views of the vault and the groupings they are drawn with (its own state: `state/views.svelte.ts`). */
  readonly viewsState: ViewsState;
  /** The state of the views (`viewsKey`) they were last asked at. */
  #viewsRev: string | undefined = undefined;

  /**
   * What the saved views stand on: the snapshot's `views_rev` (a view written here or changed outside, a pull say, changes
   * it without a new `rev`), or its `rev` for an engine that does not name it.
   */
  private get viewsKey(): string | undefined {
    return this.snapshot ? (this.snapshot.views_rev ?? this.snapshot.rev) : undefined;
  }

  /**
   * Whether the views read are behind the state of the vault: neither asked at it nor read at it. `views_rev` is the `rev`
   * of `tasks.views`, so views read after a write are not read again when the event of that write comes later.
   */
  private viewsBehind(doc: Snapshot | null = this.snapshot): boolean {
    if (!doc) return false;
    const key = doc.views_rev ?? doc.rev;
    if (key === this.#viewsRev) return false;
    return doc.views_rev === undefined || doc.views_rev !== this.viewsState.doc?.rev;
  }
  /** Blocks of the Today view the person put away. */
  get hiddenTiles(): Tile[] {
    return this.todayState.hidden;
  }
  get tileOrder(): OrderedTile[] {
    return this.todayState.order;
  }
  /** What a move of a block says to a screen reader. */
  get tileNote(): string {
    return this.todayState.note;
  }
  /** The number of the overview whose tasks are shown (none: closed). */
  get countOpen() {
    return this.todayState.countOpen;
  }
  /** The view chosen for each number; what is not here has the default. */
  get countViews() {
    return this.todayState.countViews;
  }
  /** Area names without the prefix `wkdbook-` where that is unambiguous. */
  shortAreas = $state(true);
  /** The choice of the areas shows beside each area how many tasks it would keep (`areaCounts`). */
  areaCountsShown = $state(true);
  /** The short report is offered (experimental, off unless chosen here; kept on this device). */
  briefShown = $state(false);
  /** The span the short report was last asked about. */
  briefRange = $state.raw<BriefRange>({ preset: '8h' });

  /** Can this page say anything about a span: with a hub, or from the texts of the folder (the web variant). */
  get briefOffered(): boolean {
    return this.hasHub || import.meta.env.MODE === 'web';
  }
  /**
   * A list that shows several areas sets them apart (lib/areaBands.ts): a head per area where the order keeps the areas
   * together, a band in the area's colour on each row where it mixes them. A trial; off shows the list as before.
   */
  areaSplit = $state(true);
  /** The list keeps the tasks of each area together (`listed`), in the order the engine gave inside each area. */
  groupAreas = $state(false);
  /** Every second row of a list on a quieter ground. */
  zebra = $state(false);
  /**
   * How a text of the page (a task's body, a document) goes to the clipboard: rich text, the links written out, or as
   * it is (`lib/copyAs.ts`). One choice for every copy of a text, kept in this browser.
   */
  copyFormat = $state<CopyFormat>('html');
  /** How close the rows of the lists stand. */
  density = $state<Density>('normal');
  /** How a date of a task is shown (`lib/dateFormat.ts`): only the text, never a field or a file. */
  dateFormat = $state<DateFormat>('iso');
  /** Seconds after which a message at the bottom of the page goes away by itself; 0: it stays until closed. */
  toastHide = $state(TOAST_HIDE_DEFAULT);
  /** An error message stays until it is closed, whatever `toastHide` says; only the other messages go by themselves. */
  toastErrorsStay = $state(true);
  /** A reminder that comes due is told by a system notice (popup and sound) while the page is open (`lib/deskNotice.ts`). */
  deskNotice = $state(false);
  /** What the browser allows for notices: `unsupported` where there is no way to show one. */
  deskNoticePermission = $state<NoticePermission>('unsupported');
  /** The saved views and the lists of tasks of the overview leave out the learning tasks (`lib/learning.ts`). */
  learningHidden = $state(false);
  /** XP, levels and rewards in the learning paths (off: none of them, and no notice of a level reached). */
  gamification = $state(true);
  /** The setting "Icons of the categories" (lib/icons.ts): the last step of the inheritance, on or off, and its icons. */
  categoryIconPrefs = $state.raw<CategoryIconPrefs>(DEFAULT_CATEGORY_ICON_PREFS);
  /** The icon of each category with one, by `categoryIconPrefs`: what every icon of a task takes (`shownIcon`). */
  categoryIcons = $state.raw<Readonly<Record<string, string>>>(categoryIconsOf(DEFAULT_CATEGORY_ICON_PREFS));
  /** The actions at the end of a row of a list, and whether every row shows them all the time (`lib/rowActions.ts`). */
  rowActions = $state.raw<RowActionPrefs>(DEFAULT_ROW_ACTIONS);
  /** The choice of the areas also stands in the bar at the top, for every view (a trial). */
  barAreas = $state(false);
  /** The field the statistics cut the areas up by, and the order of the areas there (`lib/stats.ts`). */
  statsDim = $state<StatDim>('status');
  statsSort = $state<StatSort>('count');
  /** Which tiles "The vault in numbers" shows, as what differs from the tiles it comes with (lib/statsTiles.ts). */
  statsTiles = $state.raw<TilePrefs>(defaultTilePrefs());
  /** Whether the filter bar of the statistics is unfolded. */
  statsFilterOpen = $state(true);
  /** The views besides the statistics whose filter bar is unfolded (folded is how they come); remembered. */
  filterOpenViews = $state.raw<FilterView[]>([]);
  /** The cards of the statistics that are folded to their head (lib/statsCards.ts). */
  statsFolded = $state.raw<StatsCard[]>([]);
  /** The page is a window of one card of the statistics (`#view=stats&card=...`): it shows that card alone. */
  statsCard = $state<StatsCard | null>(null);
  /** The history in the statistics: the figure, the period and the days of a period of the person's own. */
  statsHistory = $state.raw<HistoryPrefs>(defaultHistoryPrefs());
  /** The section "Period and sessions" of the statistics: the kind of period, the days of a named one, the pause of the sessions. */
  statsActivity = $state.raw<ActivityPrefs>(defaultActivityPrefs());
  /** The day that section is turned to; null follows today. Not remembered: a visit starts at today. */
  statsActivityAnchor = $state<string | null>(null);
  /** Counted up when the section is opened from the tile Today: it comes into view once. */
  activityShown = $state(0);
  /** Where the history was opened from (a number of the overview) and how far that page was scrolled: the way back. */
  historyFrom = $state.raw<{ view: View; scroll: number } | null>(null);
  /** Counted up each time the history is opened from elsewhere: the section then comes into view. */
  historyShown = $state(0);
  /** How far the overview is scrolled again once it is drawn (the way back from the history), else null. */
  todayScroll = $state.raw<number | null>(null);
  /**
   * `auto`: a field of the detail is written as soon as it changes (the default). `manual`: the changes of the fields
   * of a task are held as a draft (`drafts`) until the person saves them, all in one write; the other ways to change
   * a task (board, palette, menus, steps, notes) still write at once.
   */
  saveMode = $state<'auto' | 'manual'>('auto');
  /** Where the page starts and what it shows without a choice (`lib/defaults.ts`, dialog "Defaults ..."). */
  defaults = $state<Defaults>(FACTORY_DEFAULTS);
  /** The unsaved changes of the detail's fields per task id (`manual`): key -> value, `null` takes the key away. */
  drafts = $state<Record<string, Record<string, FieldValue>>>({});
  /**
   * The version of the file (etag) each draft was made on: a save is against it, so a change made meanwhile by
   * another program, or by the board of this page, is a conflict and not overwritten.
   */
  private draftBase: Record<string, string | undefined> = {};
  /** The widths the columns of the list were dragged to (`null`: the default). */
  listColumns = $state<ListColumns>(defaultColumns());
  /** How far each stage of the plan and each column of the board is folded. */
  folds = $state<FoldMemory>(emptyFolds());
  /** How the plan is drawn: its stages as cards, or as a graph (the stages as rows, the dependencies as arrows). */
  planDisplay = $state<PlanDisplay>('stages');
  /** The name this browser reserves tasks under (lib/claims.ts): tells an own claim from one of somebody else. */
  claimName = $state('');
  /** How the comparison of plans is sorted (remembered). */
  compareSort = $state<CompareSort>({ key: 'effort', desc: true });
  /** The rows of the plan graph: the stages of the engine, or the phases of the plan. */
  graphRows = $state<'stage' | 'phase'>('stage');
  /** The competence map as a picture or as a table; null: not chosen, the width of the window decides. */
  pathMapMode = $state<'map' | 'list' | null>(null);
  /** The competence map without the finished paths and projects. */
  pathMapHideDone = $state(false);
  /** The order of one's own inside the rows of the plan graph, per plan: shown only, kept in the prefs (D6). */
  graphOrder = $state.raw<GraphOrder>({});
  /** The sizes the person dragged the blocks of the page to (the tiles of today, the list). */
  tileSizes = $state<Sizes>({});
  /** The block whose grip is shown, if any (one at a time). */
  sizing = $state<string | null>(null);
  /** The day of the reader, `YYYY-MM-DD`; renewed when the window is looked at again. */
  today = $state(localToday());
  /** Where the areas hang together, from the engine (null while it has not said, or when it cannot). */
  links = $state<Links | null>(null);
  /** The engine could not answer the last question for the links: the page reads the two kinds from the list. */
  linksFailed = $state(false);
  /** Whether the list shows the finished tasks under the open ones. */
  showFinished = $state(false);
  /** The period and the step the view of the finished tasks was left on. */
  finishedPrefs = $state<FinishedPrefs>(parsePrefs(null));
  /** The one area the view of the finished tasks is narrowed to (its side bar, a row of its table), none for all. */
  doneArea = $state<string | undefined>(undefined);
  /** The period and the area the view of the decisions asks for ('' for all), and the open ones per area it was told. */
  decisionsPeriod = $state<DecisionPeriod>('');
  decisionsArea = $state('');
  decisionsOpen = $state.raw<Readonly<Record<string, number>>>({});
  /** The machine the finished tasks are narrowed to (machineChoice.ts), '' for all. */
  machine = $state('');
  /** The tile of that choice is unfolded; folded is how it comes. */
  machineOpen = $state(false);
  /** The timeline draws the finished tasks right now (its mode "actual"): it then follows the machine chosen. */
  timelineActual = $state(false);
  /** The display names of the machines, of this page only (machineLabels.ts). */
  machineLabels = $state.raw<MachineLabels>(new Map());
  /** What the task calendar shows (date field, period, finished tasks or not), kept between visits. */
  taskCalendarPrefs = $state<TaskCalendarPrefs>(parseCalendarPrefs(null));
  /** What Worktime shows at once (a week, a month, a year), kept between visits. */
  worktimeSpan = $state<WorktimeSpan>(worktimeSpan(null));
  /** The zoom and the grouping of the timeline, remembered. */
  timelinePrefs = $state<TimelinePrefs>({ ...DEFAULT_TIMELINE_PREFS });
  /** What the engine says it can do; `null` until it has answered (then nothing is held back). */
  capabilities = $state.raw<string[] | null>(null);
  /** A write is under way: the controls wait. */
  saving = $state(false);
  /** A write is sent and not answered yet: the toast on the screen is not the toast of that write. */
  answering = $state(false);
  /** Settles when the write under way has ended, its re-read included. */
  private settling: Promise<void> | null = null;

  /**
   * Settles once the write under way (if any) has ended. A write that must not be lost (a field saved by itself) waits
   * here instead of being refused: `write` sends nothing while another one is on its way. Others may wait too, so the
   * caller checks `saving` again right before `write`, in the same turn (`while (app.saving) await app.whenIdle()`):
   * `saving` is set before `write` awaits anything. A write without `settling` (`promoteAcross`) is waited for in steps.
   */
  /**
   * What was typed into an entry of a checklist that could not be saved (a conflict, a failure) when the entry left the
   * page (another list, a filter): its fields come back with it at the next open. Kept for this page only.
   */
  readonly checklistDrafts = new SvelteMap<string, ChecklistDraft>();
  /**
   * The open entries of a checklist with something not saved yet: a pause not over, a write on its way, a conflict or a
   * failure. The page asks before it is closed or reloaded while there are some, and a switch of vault waits for them.
   */
  readonly checklistPending = new SvelteSet<string>();
  /** The way each entry on the page writes what is typed into it at once (`flush`), by its id. */
  readonly checklistFlush = new Map<string, () => Promise<void>>();
  /**
   * The entries that left the page (a filter, a page of the list) while their writes were on their way, by id: shown
   * again meanwhile, an entry takes what was typed from here and goes on where those writes end.
   */
  readonly checklistLeaving = new Map<string, ChecklistLeaving>();

  /**
   * The chapters of recordings that are being changed (`RecordingPlayer`), by vault, container and file
   * (`chapterDraftKey`): kept for this page, so a draft comes back with its recording after the meeting or the task was
   * closed, and only in the vault it was typed in.
   */
  readonly chapterDrafts = new SvelteMap<string, ChapterDraft>();

  /** Chapters of a recording were typed and not saved: the page asks before it is left. */
  get hasChapterDrafts(): boolean {
    return [...this.chapterDrafts.values()].some((draft) => draft.changed);
  }

  /** The vault the drafts of the chapters are of: the one the hub named; empty where it names none. */
  get chapterVault(): string {
    return this.minutesDraftsVault ?? '';
  }

  /**
   * Whether the hub still reads `vault`, asked right before chapters are written: another tab or browser may have chosen
   * another one a moment ago, where an item of the same name would take them. When it does not, or does not say, nothing
   * is to be written, and that is said.
   */
  async stillReadsChapterVault(vault: string): Promise<boolean> {
    if (vault === '') return true;
    let now: { name: string | null };
    try {
      now = await this.hubVaultName();
    } catch (error) {
      this.say('error', 'write.failed', { code: error instanceof ApiError ? error.code : 'offline' });
      return false;
    }
    if (now.name === vault) return true;
    await this.loadVaults();
    this.say('error', 'recording.chapters.other_vault', { vault });
    return false;
  }

  /**
   * A switch of vault loads the page again and typed chapters would be gone: refused while there are some, with the
   * reason. They are saved or thrown away first.
   */
  private refusedWhileChapterDrafts(): boolean {
    if (!this.hasChapterDrafts) return false;
    this.say('error', 'vault.switch.chapters');
    return true;
  }

  /** Something typed into an entry of a checklist is not saved (yet): the page asks before it is left. */
  get hasChecklistUnsaved(): boolean {
    return this.checklistPending.size > 0 || this.checklistDrafts.size > 0;
  }

  /**
   * Write what is typed into the entries of a checklist at once and wait for it: true when nothing unsaved is left
   * (what is in a conflict or failed stays, and the caller does not leave the page then).
   */
  /**
   * Leaving the folder of the web variant must stay inside the click (the browser asks for a folder only there), so it
   * cannot wait for the writes of the checklists: while something is not saved it is refused, the writes start, and the
   * person tries again in a moment.
   */
  refusedWhileChecklistUnsaved(): boolean {
    if (!this.hasChecklistUnsaved) return false;
    void this.saveChecklists();
    this.say('error', 'vault.switch.saving');
    return true;
  }

  async saveChecklists(): Promise<boolean> {
    // Settled, not all: a write that throws (a handover refused) leaves its entry failed, the others still go through,
    // and what is not saved is counted below.
    await Promise.allSettled([
      ...[...this.checklistFlush.values()].map((flush) => flush()),
      ...[...this.checklistLeaving.values()].map((leaving) => leaving.done),
    ]);
    // An entry hung in again while they were on their way goes on with what was typed into it since.
    await Promise.allSettled([...this.checklistFlush.values()].map((flush) => flush()));
    return !this.hasChecklistUnsaved;
  }

  /**
   * The page is switching to another vault and loads again: what was typed is written (`saveChecklists`), and from
   * then on an entry takes no more input (it would stand only in a timer when the page loads again).
   */
  switchingVault = $state(false);

  async whenIdle(): Promise<void> {
    if (!this.saving) return;
    await (this.settling ?? new Promise<void>((resolve) => setTimeout(resolve, 50)));
  }
  /**
   * How many writes have ended. A control that shows a value the person chose
   * is drawn again from the model after each one: a change that was not made
   * (a conflict, a refusal) must not leave the control showing it.
   */
  writes = $state(0);
  /** The ids marked for a bulk change, in the order they were marked. */
  marks = $state.raw<string[]>([]);
  /** The same marks to look one up in: every row asks for its own, and hundreds can be marked. */
  readonly markSet: ReadonlySet<string> = $derived(new Set(this.marks));
  #toast = $state.raw<Toast | null>(null);
  /** The message shown at the bottom right; every one that is shown is noted in `messageLog`. */
  get toast(): Toast | null {
    return this.#toast;
  }
  set toast(next: Toast | null) {
    this.#toast = next;
    // Untracked: an effect that says something must not come to depend on the history it writes.
    if (next) this.messageLog = [{ at: Date.now(), kind: next.kind, text: next.text }, ...untrack(() => this.messageLog)].slice(0, MESSAGE_LOG_SIZE);
  }
  /**
   * The last messages, the newest first, for the dialog Recent messages: what went by unread can be read again. Their
   * way back (Undo) stays with the toast alone: offered later, it could undo a state that has changed since.
   */
  messageLog = $state.raw<LoggedMessage[]>([]);
  /** The dialog Recent messages is open. */
  messagesOpen = $state(false);
  /** The capture dialog is open. */
  capturing = $state(false);
  /** The title the capture dialog opens with: a line of a task that becomes a task of its own. */
  captureTitle = $state('');
  /** The area the capture dialog opens with, for such a line: that of its task. */
  captureArea = $state<string | undefined>(undefined);
  /** The plan, phase or project the capture dialog opens with (a new task made from a plan's or a project's page). */
  captureFill = $state.raw<CaptureFill>({});
  /** A card dropped among cards of another priority, waiting for the person's answer. */
  repriority = $state.raw<{ id: string; from: string; prio: number; ops: Op[] } | null>(null);
  /**
   * A task dropped on an area: what the engine says moving it there would do (a dry run), until the person confirms
   * or gives up. Nothing is written before that.
   */
  dropMove = $state.raw<{
    id: string;
    toArea: string;
    /** How many tasks go: more than one when the dropped task is one of several marked ones (they go together). */
    count: number;
    /** The version of the file the dry run was made for (one task): the move is written under it, not under a newer one. */
    etag?: string;
    /** The dry run of one task. */
    answer: Awaited<ReturnType<App['previewMove']>> | null;
    /** The dry run of the marked tasks (`count` > 1), per task. */
    checks: MoveCheck[] | null;
    /** Asked from a view: once written, the view says where the card went and follows it (`areaMoved`). */
    fromView?: boolean;
  } | null>(null);
  /** A task whose area the person wants to choose (no drag: the key or the button of the row), until it is chosen. */
  dropChoose = $state<string | null>(null);
  #dropAsks = 0;
  /** The estimate matrix (its own state: `state/matrix.svelte.ts`). */
  readonly matrixState = new MatrixState({
    lang: () => this.lang,
    tasks: () => this.tasks,
    estimate: (request, signal) => this.env.hub.estimate(request, signal),
  });
  get matrix() {
    return this.matrixState.matrix;
  }
  get matrixDraft(): Draft {
    return this.matrixState.draft;
  }
  set matrixDraft(value: Draft) {
    this.matrixState.draft = value;
  }
  get matrixFigures() {
    return this.matrixState.figures;
  }
  get matrixProblem() {
    return this.matrixState.problem;
  }
  /** The figures shown are for an older draft than the table: a question is due or under way. */
  get matrixPending(): boolean {
    return this.matrixState.pending;
  }
  /** How far the vault lies behind its server (its own state: `state/vaultSync.svelte.ts`). */
  readonly vaultSyncState = new VaultSyncState({
    asks: () => this.env.mode !== 'web',
    vaultSync: () => this.env.hub.vaultSync(),
  });
  /** The repo tiles of this device (their own state: `state/repos.svelte.ts`). */
  readonly reposState = new ReposState({
    repos: () => this.env.hub.repos(),
    repoAdd: (body) => this.env.hub.repoAdd(body),
    repoSuggest: () => this.env.hub.repoSuggest(),
    repoSave: (body) => this.env.hub.repoSave(body),
  });

  /**
   * The mail the hub writes for the reminders of `ids` to the address `to`, in the language of the page. With `shown`
   * (the mail the page showed) the hub sends it, and only if it is still that mail. A refusal is an `ApiError` with
   * the hub's code (the view of the reminders words it).
   */
  remindersMail(to: string, ids: string[], shown?: RemindersMail): Promise<RemindersMail> {
    const lang = this.lang === 'de' ? 'de' : 'en';
    return this.env.hub.remindersMail(shown ? { to, ids, lang, send: true, digest: shown.digest } : { to, ids, lang, send: false });
  }

  /** The state of the repo of a tile (its checkout, the CI of its newest push), as the hub asks `git` and `gh`. */
  repoStatus(id: string, fresh: boolean): Promise<RepoStatus> {
    return this.env.hub.repoStatus(id, fresh);
  }

  repoCommits(since: string, until: string, signal?: AbortSignal): Promise<unknown> {
    return this.env.hub.repoCommits(since, until, signal);
  }

  /** What `/api/tasks/brief` answers for a span in seconds (`lib/brief.ts` reads it). */
  brief(since: number, until: number, signal?: AbortSignal): Promise<unknown> {
    return this.env.hub.brief(since, until, signal);
  }

  /** Whether phones are paired and the person was told that they see every area. */
  phoneView(): Promise<{ paired: boolean; told: boolean; brief: boolean }> {
    return this.env.hub.phoneView();
  }

  phoneViewTold(): Promise<void> {
    return this.env.hub.phoneViewTold();
  }

  /** Say whose commits an address is, for the short report. */
  setBriefMine(address: string, mine: boolean): Promise<void> {
    return this.env.hub.setBriefMine(address, mine);
  }

  /** A text onto the clipboard (a command to paste into a terminal); false when the browser did not let it. */
  copyText(text: string): Promise<boolean> {
    return this.env.out.copy(text);
  }

  /**
   * A Markdown text onto the clipboard in `as` (`appkit-ui/copy`, loaded then, as it brings the parser): rich text
   * (HTML beside the Markdown), the links written out, or as it is. Says how it went, nothing is told. As it is needs
   * neither the kit nor its parser: the plain way of every other copy.
   */
  async clip(text: string, as: CopyFormat): Promise<CopyResult> {
    if (as === 'raw') return (await this.env.out.copy(text)) ? 'copied' : 'failed';
    try {
      // Loaded ahead where a copy is offered (`preloadCopy`): a browser may refuse a write long after the click.
      const { copyPayload } = this.copyKit ?? (await this.preloadCopy());
      return await this.env.out.copyAs(copyPayload(text, as));
    } catch {
      return 'failed';
    }
  }

  /** The kit's copy once it is loaded: a copy then needs no load between the click and the clipboard. */
  private copyKit: typeof import('appkit-ui/copy') | null = null;
  private copyKitLoad: Promise<typeof import('appkit-ui/copy')> | null = null;

  /**
   * Load the kit's copy ahead (it brings the Markdown parser): where a copy of a text is shown or a menu with the copies
   * of an export opens. A browser such as Safari takes a write to the clipboard only close to the click, not after a
   * part of the page was fetched first. A failed load is tried again at the next copy.
   */
  preloadCopy(): Promise<typeof import('appkit-ui/copy')> {
    this.copyKitLoad ??= import('appkit-ui/copy').then(
      (kit) => (this.copyKit = kit),
      (error: unknown) => {
        this.copyKitLoad = null;
        throw error;
      },
    );
    return this.copyKitLoad;
  }

  /** A text of the page (a task's body, a document) onto the clipboard in `as` (the choice kept), told in a toast. */
  async copyAs(text: string, as: CopyFormat = this.copyFormat): Promise<CopyResult> {
    const result = await this.clip(text, as);
    if (result === 'failed') this.tell('error', 'copyas.failed');
    else if (result === 'text') this.tell('ok', 'copyas.text_only');
    else this.tell('ok', `copyas.done.${as}`);
    return result;
  }

  /**
   * An export onto the clipboard: Markdown in `as` (`CopyFormat`), CSV and JSON as they are. A rich text the browser
   * would not take is said (only the Markdown went); `ok` is false when nothing went.
   */
  private async copyExport(text: string, format: string, as: CopyFormat): Promise<{ ok: boolean; textOnly: boolean }> {
    const result = await this.clip(text, format === 'markdown' ? as : 'raw');
    return { ok: result !== 'failed', textOnly: result === 'text' };
  }

  /** The image of a tile, read with the session. */
  repoImage(id: string): Promise<Blob | null> {
    return this.env.hub.repoImage(id);
  }

  /** Show the folder of a tile in the file manager, or start Neovim in it, on the machine of the hub. */
  async openRepo(id: string, what: 'folder' | 'nvim'): Promise<void> {
    try {
      await this.env.hub.repoOpen(id, what);
    } catch (error) {
      this.say('error', 'repos.open_failed', { message: error instanceof Error ? error.message : '' });
    }
  }

  /** The graph of one task in the plan view (its own state: `state/graph.svelte.ts`). */
  readonly graphState = new GraphState({
    ready: () => this.phase === 'ready',
    can: (capability) => this.can(capability),
    lang: () => this.lang,
    rev: () => this.snapshot?.rev,
    showPlan: () => this.setView('plan'),
    planFor: (id, direction) => this.env.hub.planFor(id, direction),
  });
  get graph() {
    return this.graphState.graph;
  }
  get graphDoc() {
    return this.graphState.doc;
  }
  get graphProblem() {
    return this.graphState.problem;
  }
  get graphWantsFocus(): boolean {
    return this.graphState.wantsFocus;
  }
  set graphWantsFocus(value: boolean) {
    this.graphState.wantsFocus = value;
  }
  /** The check of the vault as a job and its findings (its own state: `state/check.svelte.ts`). */
  readonly checkState = new CheckState({
    ready: () => this.phase === 'ready',
    can: (capability) => this.can(capability),
    lang: () => this.lang,
    rev: () => this.snapshot?.rev,
    tasks: () => this.tasks,
    checkStart: (request) => this.env.hub.checkStart(request),
    checkState: () => this.env.hub.checkState(),
  });
  get checking(): boolean {
    return this.checkState.checking;
  }
  get checkJob() {
    return this.checkState.job;
  }
  get checkProblem() {
    return this.checkState.problem;
  }
  /** A card that goes to the blocked column and has no blocker yet, waiting for the person's answer. */
  blocking = $state.raw<{ id: string } | null>(null);
  /** The changes the engine refused because the file moved on (its own state: `state/conflicts.svelte.ts`). */
  /** The vaults the hub can read (its own state: `state/vaults.svelte.ts`). */
  readonly vaultsState = new VaultsState({
    ready: () => this.phase === 'ready',
    vaults: () => this.env.hub.vaults(),
    selectVault: (name) => this.env.hub.selectVault(name),
    addVault: (name, path) => this.env.hub.addVault(name, path),
    removeVault: (name) => this.env.hub.removeVault(name),
    moveVault: (name, path) => this.env.hub.moveVault(name, path),
    createVault: (path, area) => this.env.hub.createVault(path, area),
    revealVault: () => this.env.hub.revealVault(),
    pickFolder: () => this.env.hub.pickVaultFolder(),
    say: (kind, key, params) => this.say(kind, key, params),
  });
  get vaultList(): VaultList | null {
    return this.vaultsState.list;
  }
  get managingVaults(): boolean {
    return this.vaultsState.managing;
  }
  get vaultBusy(): boolean {
    return this.vaultsState.busy;
  }
  get vaultsFailed(): boolean {
    return this.vaultsState.failed;
  }
  /** The first start in the page (its own state: `state/setup.svelte.ts`). */
  readonly setupState = new SetupState({
    setup: () => this.env.hub.setup(),
    setupVault: (area) => this.env.hub.setupVault(area),
    setupExample: () => this.env.hub.setupExample(),
    setupNvim: () => this.env.hub.setupNvim(),
    installProgram: (autostart, shortcut) => this.env.hub.installProgram(autostart, shortcut),
    declineInstall: () => this.env.hub.declineInstall(),
    reload: () => (this.env.reload ?? (() => undefined))(),
  });
  /** The Info dialog (its own state: `state/about.svelte.ts`). */
  readonly aboutState = new AboutState({
    available: () => this.phase === 'ready' || (this.phase === 'unavailable' && this.env.hub.hasToken),
    about: () => this.env.hub.about(),
  });
  get about(): AboutDialog {
    return this.aboutState.dialog;
  }
  /** The window "Versions" is open. */
  versionsOpen = $state(false);
  /** What this build is, for the window "Versions" and the update of the web variant (the Info dialog keeps its own). */
  readAbout(): Promise<About> {
    return this.env.hub.about();
  }
  /**
   * How the page runs, as the page that made the app says it (`Env.mode`): `web` for the web variant, `null` for the
   * page of the hub. Known before the first read, so nothing the web variant cannot do is ever shown there.
   */
  readonly mode: 'web' | null;
  /** The vault is shown only (`Env.readOnly`): a banner says so, a change is refused with the reason. */
  readonly readOnly: boolean;
  /** Why nothing can be saved in a vault that is shown only: the sentence of the status, and the one of a refused change. */
  get readOnlyWhy(): { banner: string; refused: string } {
    return (
      this.env.readOnlyWords?.(this.lang) ?? {
        banner: translate(this.lang, 'web.readonly.banner'),
        refused: translate(this.lang, 'write.read_only'),
      }
    );
  }
  /**
   * The controls that change a task are not to be used now: a write is under way, or the page shows the vault read
   * only. What the views lock (`disabled`, `readonly`, `draggable`) reads this, not `saving`.
   */
  get locked(): boolean {
    return this.saving || this.readOnly;
  }
  /** The page is a hub's: what the hub reads or keeps beside the vault is there. The web variant has none. */
  get hasHub(): boolean {
    return this.mode !== 'web';
  }
  /**
   * What the hub said it does on its machine (`hello`); before the first answer nothing is left out, so that the page of
   * a PC does not grow its buttons a moment after it is drawn.
   */
  #offered = $state.raw<Pick<Hello, 'localActions'>>({});
  /**
   * The hub does this on its machine: `programs` (an editor, a file manager, another app), `sheets` (a run of test
   * sheets), `folders` (a dialog, or a path that is typed), `install`, `ai_desktop`: the list of the hub is
   * `server/local.rs`. A hub that runs as a server does none of it, and the web variant has no hub.
   */
  onMachine(action: 'programs' | 'sheets' | 'folders'): boolean {
    return this.hasHub && offersLocal(this.#offered, action);
  }
  /**
   * The page can start something on the machine or read from it: show the vault's folder in the file explorer, open a
   * task's file in the editor, attach a screenshot from the clipboard or the screenshot folder.
   */
  get machineActions(): boolean {
    return this.onMachine('programs');
  }
  /** A file can be attached to a task: the engine can, and there is a hub that takes it. */
  get canAttach(): boolean {
    return this.hasHub && this.can('attach');
  }
  readonly conflictsState = new ConflictsState((mode) => safe(() => this.env.prefs.setItem('tasks-desktop.conflict-mode', mode)));
  get conflicts(): Conflict[] {
    return this.conflictsState.list;
  }
  /** The conflict center is open. */
  get conflictsOpen(): boolean {
    return this.conflictsState.open;
  }
  /** How the conflict center shows its list: every conflict (the default), or one at a time. */
  get conflictMode(): ConflictMode {
    return this.conflictsState.mode;
  }
  /** What the tile Today shows: the kind of period, the days of a named one, the evaluations chosen. */
  get dailyPrefs() {
    return this.todayState.daily;
  }
  /** The command palette is open. */
  palette = $state(false);
  /** What the palette's choices were, to put them first next time. */
  frecency = $state.raw<Frecency>({});
  /** The run of test sheets, as the hub last told it. */
  sheetRun = $state.raw<SheetRunState | null>(null);
  /** The check over all vaults, as the hub last told it. */
  checkAll = $state.raw<CheckAll | null>(null);
  /**
   * The other vaults of the hub with their areas, for "Make it a task" of an entry of a list (`promote_targets`); null
   * while not read and where there are none (one vault, the web variant).
   */
  promoteTargets = $state.raw<PromoteTargets | null>(null);
  /**
   * The vaults (the one read first) when `promoteTargets` was read (`undefined`: never): another vault read, or a vault
   * added or removed, reads them anew.
   */
  #promoteTargetsOf: string | undefined = undefined;
  /** The number of the last read of `promoteTargets`: an answer of an older read is dropped. */
  #promoteTargetsRead = 0;
  /** The version of this program, for the hint of its mark. */
  appVersion = $state('');
  /** Whether the hub starts at login; null: nothing to switch here. */
  autostart = $state<boolean | null>(null);
  /** Whether a hub in the background stays without a page (`keep_running`); null: nothing to switch here. */
  keepRunning = $state<boolean | null>(null);
  /** The variables the engine gets besides the fixed ones (`engine_vars`); null: this hub offers no list (web variant). */
  engineVars = $state<EngineVars | null>(null);
  /** The folders whose PDFs the hub may open from a learning point, and the viewer; null: this hub opens none. */
  reading = $state<Reading | null>(null);
  /** The mail account of the hub (never its password); null: this hub offers none (web variant). */
  mailAccount = $state<MailAccount | null>(null);
  /** The options: the tab shown, and the question before something entered there is lost. */
  readonly options = new OptionsState();
  /** The state of the hub's engine (tab Hub of the options); null: this hub has no such route (the web variant). */
  hubControl = $state<HubControl | null>(null);
  /** A new start of the engine is under way: a second one waits for it. */
  restartingEngine = $state(false);
  /** ai-desktop as the hub finds it; null: nobody can say (the web variant), and the Options menu has no switch. */
  aiDesktop = $state<AiDesktop | null>(null);
  /** The switch "Show AI functions" (`tasks-desktop.ai`): on unless turned off; it only counts where ai-desktop is found. */
  aiWanted = $state(true);
  /** The task the dialog "Hand to an agent" is open for; null: closed. */
  agentFor = $state<string | null>(null);
  /** What a hand-over does by default: only fill in the job (`prefill`) or run it at once; kept (`tasks-desktop.agent-mode`). */
  agentMode = $state<'prefill' | 'run'>('prefill');
  /**
   * Open the dashboard of ai-desktop at the job after a hand-over (a tab of its own): off by default, kept
   * (`tasks-desktop.agent-dashboard`). Without it the hub cannot bring ai-desktop to the front (it runs in the
   * background), so Windows only flashes its button in the task bar.
   */
  agentDashboard = $state(false);
  /** A hand-over is under way: the dialog sends nothing twice. */
  agentSending = $state(false);
  /**
   * A review of a finished task or a prepared decision, on its way or back (one at a time): what the dialog
   * "Answer of the agent" shows. Nothing is written until the person adopts it.
   */
  answer = $state.raw<AnswerView | null>(null);
  /** Counts the runs: a closed or replaced one stops watching its job. */
  #answerRun = 0;
  /** The yes or no to a job that waits for one (a private area on a model that is not local). */
  #answerConfirm: ((yes: boolean) => void) | null = null;
  /** The plan wizard is open. */
  planning = $state(false);
  /** The task that is being finished, with what the engine says that does. */
  finishing = $state.raw<{ id: string; preview: DonePreview } | null>(null);
  /** Finishing a task asks first (the dialog with the preview of the engine); off, it is written at once with Undo. */
  confirmDone = $state(true);
  /** `startFinish` is on its way (the preview, and without the question the write). */
  #finishPending = false;
  private opCount = 0;
  selectedId = $state<string | null>(null);
  /** The plan the plan view is narrowed to ('': every task); kept when the view is left. */
  planChoice = $state('');
  /** The learning path open in the view of the learning paths ('': none chosen yet); kept when the view is left. */
  pathChoice = $state('');
  /** The report or reference work open in the tab Documents ('': none chosen yet); kept when the view is left. */
  reportChoice = $state('');
  /** The rule a reference of the document opened in its float ('': none); part of the place, so Back closes it. */
  ruleChoice = $state('');
  /** The file of the document shown in the reader of the tab Documents, relative to the vault ('': the text). */
  reportFileChoice = $state('');
  /**
   * The project the plan view shows as its page (`ProjectPage`) while no plan is chosen; empty for none. Choosing a plan
   * in the plan view's choice leaves it, the trail over a plan of a project comes back to it.
   */
  projectChoice = $state('');
  /** What the plan wizard makes (a plan or a project) and the project a new plan goes to. */
  planningKind = $state<PlanKind>('plan');
  planningProject = $state('');
  /** The area the plan wizard opens with (the area of the task it was opened for); undefined: the area written to. */
  planningArea = $state<string | undefined>(undefined);
  /**
   * What happens with the new plan when the wizard was opened from a choice (the plan of a task): it is handed the id
   * instead of the plan view opening the plan.
   */
  private planningThen: ((id: string) => void) | null = null;

  tasks = $state.raw<TaskEntry[]>([]);
  /**
   * The keys of the view on screen that has its own (the acceptance: `j`/`k` over its points, Space ticks): the view sets
   * it while it is shown and takes it away when it goes. Called by the page's key handler after the keys every view has
   * (dialogs, typing, the `g` chord); true when it took the key.
   */
  viewKeys: ((event: KeyboardEvent) => boolean) | null = null;
  /**
   * What the button of the tab makes, where the view on screen knows more of it than the tab (the calendar: the day that
   * is shown). Set and taken away by the view, like `viewKeys`.
   */
  newHere: (() => void) | null = null;
  snapshot = $state.raw<Snapshot | null>(null);
  /** The named lists of the engine (read only; the ones of the editor, built in, or from its configuration). */
  engineLists = $state.raw<EngineList[]>([]);
  #engineListsAsked = false;
  /** The ranges the property form offers: the engine's (`hello.enums`) once the hub has passed them on. */
  ranges = $state.raw<Ranges>(DEFAULT_RANGES);
  #enumsAsked = false;
  /** The order the list is shown in: a word of the engine's `--sort`, or its plan order. */
  sort = $state<SortWord>('default');
  /** The places the engine gave the ids for `sort`; a task it does not name yet comes after the named ones. */
  #order = $state.raw<Map<string, number> | null>(null);
  #orders = 0;
  next = $state.raw<Next | null>(null);
  /** The categories `next` was asked without (`nextWithout` when it was read). */
  nextLeftOut = $state.raw<readonly string[]>(NO_CATEGORIES);
  /** What the parked tasks wait for, as the engine counts it (`waits`); `null` until read, or for an engine without it. */
  waits = $state.raw<Waits | null>(null);
  hubAreas = $state.raw<HubArea[]>([]);
  detail = $state.raw<Detail>({ state: 'none' });
  /** What the hub found in the text of the tasks for the words in the filter. */
  textSearch = $state.raw<{ query: string; result: SearchResult } | null>(null);
  /** What was kept in the browser last (`keepList`); null: nothing, or it was cleared. */
  #kept: { doc: Snapshot; etag: string | null; areas: readonly HubArea[]; hubVault: string | null; at: number } | null = null;
  /** When the list shown was saved, if it is from the cache and not yet confirmed. */
  cachedAt = $state<number | null>(null);

  private etag: string | null = null;
  /** The page was stopped (the kit's `StreamSession` knows). */
  private get stopped(): boolean {
    return this.stream.stopped;
  }
  /** The read in progress (and the reads it repeats), if any. */
  private loop: Promise<void> | null = null;
  private dirty = false;
  /** The first list is being read (the page holds none yet): the start says "Reading the vault" (a large one takes long). */
  readingVault = $state(false);
  /** First reads in a row that the hub ended for their time while it went on reading (`FIRST_READ_RETRIES`). */
  #slowFirstReads = 0;

  constructor(readonly env: Env) {
    this.mode = env.mode ?? null;
    this.readOnly = env.readOnly === true;
    // The day of the page's own clock (`env.now`), not of the machine: a page started on a set day (the tests, a
    // preview) must not count from the real one.
    this.today = localToday(new Date(env.now()));
    // Made here, not as a field: it reads the profile at once, and the fields are made before `env` is held.
    this.todayState = new TodayState({
      lang: () => this.lang,
      getItem: (key) => safe(() => env.prefs.getItem(key)),
      setItem: (key, value) => void safe(() => env.prefs.setItem(key, value)),
    });
    this.minutesShortcuts = parseShortcuts(safe(() => env.prefs.getItem(MINUTES_SHORTCUTS_KEY)));
    this.pins = this.#newPins();
    this.viewsState = new ViewsState({
      can: (capability) => this.can(capability),
      rev: () => this.snapshot?.rev,
      views: () => env.hub.views(),
      groupings: () => env.hub.groupings(),
      // A change while a write is on its way is refused with a word, as on the board (not dropped without one).
      write: (ops) => (this.refusedWhileSaving() ? Promise.resolve(null) : this.write(ops)),
      readOnly: () => this.readOnly,
      remembered: () => safe(() => env.prefs.getItem(OPEN_VIEW_KEY)) || null,
      // The id names its area: it is kept only for an area whose class may be kept in the browser (as the cache).
      remember: (id) => {
        const keep = id !== null && this.mayRememberArea(areaOfId(id));
        safe(() => env.prefs.setItem(OPEN_VIEW_KEY, keep ? id : ''));
      },
    });
    this.prefs = new Preferences<Lang>(
      env.prefs,
      { lang: 'tasks-desktop.lang', theme: 'tasks-desktop.theme', shortcuts: 'tasks-desktop.shortcuts' },
      LANGS,
      env.preferredLanguages,
      'en',
    );
    this.shortAreas = safe(() => env.prefs.getItem('tasks-desktop.short-areas')) !== 'off';
    this.areaCountsShown = safe(() => env.prefs.getItem('tasks-desktop.area-counts')) !== 'off';
    this.areaSplit = safe(() => env.prefs.getItem('tasks-desktop.area-split')) !== 'off';
    this.briefShown = safe(() => env.prefs.getItem('tasks-desktop.brief')) === 'on';
    this.briefRange = parseRange(safe(() => env.prefs.getItem('tasks-desktop.brief-range')) ?? null);
    this.zebra = safe(() => env.prefs.getItem('tasks-desktop.zebra')) === 'on';
    this.copyFormat = readCopyFormat(safe(() => env.prefs.getItem(COPY_FORMAT_KEY)) ?? null);
    this.density = parseDensity(safe(() => env.prefs.getItem('tasks-desktop.density')) ?? null);
    this.dateFormat = parseDateFormat(safe(() => env.prefs.getItem('tasks-desktop.date-format')) ?? null);
    this.confirmDone = safe(() => env.prefs.getItem('tasks-desktop.confirm-done')) !== 'off';
    this.toastHide = parseToastHide(safe(() => env.prefs.getItem('tasks-desktop.toast-hide')) ?? null);
    this.toastErrorsStay = safe(() => env.prefs.getItem('tasks-desktop.toast-errors-stay')) !== 'off';
    this.deskNoticePermission = env.notify?.permission() ?? 'unsupported';
    this.deskNotice = this.deskNoticePermission === 'granted' && safe(() => env.prefs.getItem('tasks-desktop.desk-notice')) === 'on';
    this.learningHidden = safe(() => env.prefs.getItem('tasks-desktop.hide-learning')) === 'on';
    this.gamification = safe(() => env.prefs.getItem('tasks-desktop.gamification')) !== 'off';
    this.#takeCategoryIcons(parseCategoryIcons(safe(() => env.prefs.getItem(CATEGORY_ICONS_KEY))));
    this.rowActions = parseRowActions(safe(() => env.prefs.getItem('tasks-desktop.row-actions')) ?? null);
    this.groupAreas = safe(() => env.prefs.getItem('tasks-desktop.group-areas')) === 'on';
    this.barAreas = safe(() => env.prefs.getItem('tasks-desktop.bar-areas')) === 'on';
    this.aiWanted = safe(() => env.prefs.getItem('tasks-desktop.ai')) !== 'off';
    this.agentMode = safe(() => env.prefs.getItem('tasks-desktop.agent-mode')) === 'run' ? 'run' : 'prefill';
    this.agentDashboard = safe(() => env.prefs.getItem('tasks-desktop.agent-dashboard')) === 'on';
    const stats = parseStatsPrefs(safe(() => env.prefs.getItem('tasks-desktop.stats')));
    this.statsDim = stats.dim;
    this.statsSort = stats.sort;
    this.statsTiles = parseTilePrefs(safe(() => env.prefs.getItem('tasks-desktop.stats-tiles')));
    this.statsFilterOpen = safe(() => env.prefs.getItem('tasks-desktop.stats-filter')) !== 'closed';
    this.filterOpenViews = parseFilterViews(safe(() => env.prefs.getItem('tasks-desktop.filter-open')));
    this.statsFolded = parseCardFolds(safe(() => env.prefs.getItem('tasks-desktop.stats-folds')));
    this.statsHistory = parseHistoryPrefs(safe(() => env.prefs.getItem('tasks-desktop.stats-history')));
    this.statsActivity = parseActivityPrefs(safe(() => env.prefs.getItem('tasks-desktop.stats-activity')));
    this.taskPlace = parseTaskPlace(safe(() => env.prefs.getItem('tasks-desktop.task-place')));
    this.detailFolded = parseFolded(safe(() => env.prefs.getItem('tasks-desktop.detail-folds')));
    this.listsFolded = foldedLists(safe(() => env.prefs.getItem(LIST_FOLDS_KEY)));
    this.saveMode = safe(() => env.prefs.getItem('tasks-desktop.save-mode')) === 'manual' ? 'manual' : 'auto';
    this.listColumns = parseColumns(safe(() => env.prefs.getItem('tasks-desktop.list-columns')));
    const display = safe(() => env.prefs.getItem('tasks-desktop.plan-display'));
    this.planDisplay = display === 'graph' || display === 'compare' ? display : 'stages';
    this.compareSort = parseCompareSort(safe(() => env.prefs.getItem('tasks-desktop.compare-sort')) ?? null);
    this.claimName = cleanClaimName(safe(() => env.prefs.getItem('tasks-desktop.claim-name')) ?? '');
    this.graphRows = safe(() => env.prefs.getItem('tasks-desktop.graph-rows')) === 'phase' ? 'phase' : 'stage';
    const mapMode = safe(() => env.prefs.getItem('tasks-desktop.pathmap-mode'));
    this.pathMapMode = mapMode === 'map' || mapMode === 'list' ? mapMode : null;
    this.pathMapHideDone = safe(() => env.prefs.getItem('tasks-desktop.pathmap-hide-done')) === '1';
    this.tileSizes = parseSizes(safe(() => env.prefs.getItem('tasks-desktop.sizes')));
    this.sort = this.#readVaultPrefs();
    this.conflictsState.mode = parseConflictMode(safe(() => env.prefs.getItem('tasks-desktop.conflict-mode')));
    this.finishedPrefs = parsePrefs(safe(() => env.prefs.getItem('tasks-desktop.finished')));
    this.machine = parseMachineChoice(safe(() => env.prefs.getItem('tasks-desktop.machine')));
    this.machineOpen = safe(() => env.prefs.getItem('tasks-desktop.machine-open')) === 'open';
    this.machineLabels = parseLabels(safe(() => env.prefs.getItem('tasks-desktop.machine-names')));
    this.timelinePrefs = parseTimelinePrefs(safe(() => env.prefs.getItem('tasks-desktop.timeline')));
    this.taskCalendarPrefs = parseCalendarPrefs(safe(() => env.prefs.getItem('tasks-desktop.task-calendar')));
    this.worktimeSpan = worktimeSpan(safe(() => env.prefs.getItem('tasks-desktop.worktime')) ?? null);
    // The page opens on the view it was left on, or on the one the defaults name.
    this.view = this.#openedOn = startView(this.defaults, safe(() => env.prefs.getItem('tasks-desktop.view')) ?? null);
  }

  /** The view the start chose of its own (what the page was left on, or the default); null once a view was asked for. */
  #openedOn: View | null = null;

  /** Read what is kept per vault, the view aside; answers the order to start with. */
  #readVaultPrefs(): SortWord {
    const kept = (key: string): string | null => safe(() => this.env.prefs.getItem(key)) ?? null;
    this.folds = parseFolds(kept('tasks-desktop.folds'));
    this.graphOrder = parseGraphOrder(kept('tasks-desktop.graph-order'));
    this.frecency = parseFrecency(kept('tasks-desktop.frecency'));
    this.defaults = parseDefaults(kept(DEFAULTS_KEY));
    this.studyShown = kept('tasks-desktop.calendar-study') === 'on';
    // The filter and the order used last, or the defaults where there are none (or when the person starts with them).
    const start = startChoice(this.defaults, { filter: kept('tasks-desktop.filter'), sort: kept('tasks-desktop.sort') });
    this.#filter = parseFilter(start.filter);
    this.#filterVault = filterVaultOf(start.filter);
    return start.sort;
  }

  /**
   * The hub reads another vault than the one this page started with (chosen in another tab or browser): what is kept per
   * vault is read again for it. The view follows only before the first list and while it is the one the start chose: a
   * page somebody reads, or an address that names its view, is not taken elsewhere.
   */
  #takeVaultPrefs(): void {
    const sort = this.#readVaultPrefs();
    this.pins = this.#newPins();
    // the words of the search are gone with the filter
    this.scheduleTextSearch('', 0);
    this.viewsState.openId = safe(() => this.env.prefs.getItem(OPEN_VIEW_KEY)) || null;
    if (sort !== this.sort) {
      this.sort = sort;
      this.#order = null;
      // before the first list the order is read with it (`readOnce`)
      if (this.snapshot) void this.readOrder();
    }
    if (this.snapshot || this.oneTask || this.statsCard !== null || this.view !== this.#openedOn) return;
    const view = startView(this.defaults, safe(() => this.env.prefs.getItem('tasks-desktop.view')) ?? null);
    if (view === this.view) return;
    this.view = this.#openedOn = view;
    // no step of the person's: the history takes it in the entry of the place
    this.#fellBack = true;
    this.#leaveViewsNotThere();
  }

  /** Change the defaults; kept in this browser at once. */
  setDefaults(patch: Partial<Defaults>): void {
    this.defaults = { ...this.defaults, ...patch };
    safe(() => this.env.prefs.setItem(DEFAULTS_KEY, serializeDefaults(this.defaults)));
  }

  /** The filter shown now becomes the default one, with the vault it was made in (the search words are not part). */
  takeFilterAsDefault(): void {
    this.setDefaults({ filter: serializeFilter(this.#filter, this.#filterVault) });
  }

  /**
   * The filter and the order go back to the defaults. A default filter made in another vault is not taken over (its
   * areas, tags and plans are not those of this one): the list shows everything then.
   */
  applyDefaults(): void {
    const text = this.defaults.filter || null;
    const vault = filterVaultOf(text);
    const foreign = text !== null && typeof vault === 'string' && typeof this.#hubVault === 'string' && vault !== this.#hubVault;
    // The default filter is of its own vault, not of the one the filter shown before was made in: when the hub has not
    // named its vault yet, `loadVaults` then judges it by the right one.
    if (!foreign && text !== null) this.#filterVault = vault;
    this.filter = foreign ? freshFilter() : parseFilter(text);
    this.scheduleTextSearch('', 0);
    this.setSort(this.defaults.sort);
  }

  /** Everything of the dialog back as it came: the defaults, the switches beside them, and filter and order. */
  resetToFactory(): void {
    this.setDefaults(FACTORY_DEFAULTS);
    this.setShortAreas(true);
    this.setAreaCounts(true);
    this.setAreaSplit(true);
    this.setBriefShown(false);
    this.setZebra(false);
    this.setCopyFormat('html');
    this.setDensity('normal');
    this.setDateFormat('iso');
    this.setConfirmDone(true);
    void this.setDeskNotice(false);
    this.setLearningHidden(false);
    this.setRowActions(DEFAULT_ROW_ACTIONS);
    this.setGroupAreas(false);
    this.setBarAreas(false);
    this.setSaveMode('auto');
    this.setCategoryIcons(DEFAULT_CATEGORY_ICON_PREFS);
    this.setToastHide(TOAST_HIDE_DEFAULT);
    this.setToastErrorsStay(true);
    for (const view of LAYOUT_VIEWS) this.resetLayout(view);
    for (const view of FILTER_VIEWS) this.setFilterOpen(view, false);
    this.applyDefaults();
  }

  /**
   * Whether the layout of a view is not as it came: what `resetLayout` would change. The list: the widths of its
   * columns and the size of its block; the plan: stages or graph or comparison, the rows and the order of the graph, the
   * sort of the comparison, the folded stages; the statistics: the field and the order; Today: the order, the hidden
   * blocks and their sizes.
   */
  layoutChanged(view: LayoutView): boolean {
    switch (view) {
      case 'list':
      {
        // Column by column: the same widths in another order of the keys are no change.
        const first = defaultColumns();
        return COLUMN_KEYS.some((key) => this.listColumns[key] !== first[key]) || this.tileSizes.list !== undefined;
      }
      case 'plan': {
        const sort = parseCompareSort(null);
        return (
          this.planDisplay !== 'stages' ||
          this.graphRows !== 'stage' ||
          Object.keys(this.graphOrder).length > 0 ||
          this.compareSort.key !== sort.key ||
          this.compareSort.desc !== sort.desc ||
          Object.keys(this.folds.plan).length > 0 ||
          this.filterOpen('plan')
        );
      }
      case 'stats': {
        const stats = parseStatsPrefs(null);
        return (
          this.statsDim !== stats.dim ||
          this.statsSort !== stats.sort ||
          !isDefaultTiles(this.statsTiles) ||
          !this.statsFilterOpen ||
          this.statsFolded.length > 0 ||
          !isDefaultHistory(this.statsHistory)
        );
      }
      case 'today':
        return this.tileOrderChanged || this.hiddenTiles.length > 0 || TODAY_TILES.some((tile) => this.tileSizes[tile] !== undefined);
    }
  }

  /** Put the layout of one view back as it came (`layoutChanged` says what that is). Nothing of the vault changes. */
  resetLayout(view: LayoutView): void {
    switch (view) {
      case 'list':
        this.setListColumns(defaultColumns());
        this.setTileSize('list', null);
        return;
      case 'plan':
        this.setPlanDisplay('stages');
        this.setGraphRows('stage');
        this.graphOrder = {};
        safe(() => this.env.prefs.setItem('tasks-desktop.graph-order', '{}'));
        this.setCompareSort(parseCompareSort(null));
        this.setFolds('plan', {});
        this.setFilterOpen('plan', false);
        return;
      case 'stats': {
        const stats = parseStatsPrefs(null);
        this.setStats(stats.dim, stats.sort);
        this.setStatsTiles(defaultTilePrefs());
        this.setStatsFilterOpen(true);
        this.statsFolded = [];
        safe(() => this.env.prefs.setItem('tasks-desktop.stats-folds', '[]'));
        this.setStatsHistory(defaultHistoryPrefs());
        return;
      }
      case 'today':
        this.resetTileOrder();
        this.showTiles();
        for (const tile of TODAY_TILES) if (this.tileSizes[tile] !== undefined) this.setTileSize(tile, null);
        return;
    }
  }

  // ── derived ───────────────────────────────────────────────────────────

  /** For every task the areas it touches (its own and those of the tasks it is linked with). */
  crossIndex = $derived.by(() => {
    const doc = this.linksNow;
    if (doc) return indexOfLinks(doc);
    // The engine will say: nothing is shown from the list meanwhile (it would be a second rule, and a flicker).
    if (this.linksPending) return new Map<string, Set<string>>();
    return touchedAreas(this.tasks);
  });

  /** The links of the state of the list that is shown, or null (an older state is never shown as the current one). */
  get linksNow(): Links | null {
    return this.links !== null && this.links.rev === this.snapshot?.rev ? this.links : null;
  }

  /** The engine has links and the answer for this state is still on its way. */
  get linksPending(): boolean {
    return this.capabilities !== null && this.can('links') && !this.linksFailed && this.linksNow === null;
  }

  /** The ids the engine counts as quick wins (its figure of the estimate), or undefined when the engine gave none. */
  quickWinSet = $derived.by((): ReadonlySet<string> | undefined => {
    const ids = this.snapshot?.estimate?.quick_wins;
    return ids === undefined ? undefined : new Set(ids);
  });

  /** The projects of the vault (capability `projects`; none from an older engine). */
  projects = $derived.by((): Project[] => projectsOf(this.snapshot));

  /** For every plan of a project, the project's id. */
  private planProjectIndex = $derived.by(() => planProjects(this.snapshot?.plans ?? []));

  /** The project a task belongs to: its own or that of its plan (`projects.ts`). */
  readonly projectOf = (task: TaskEntry): string | undefined => projectOfTask(task, this.planProjectIndex);

  /** How many written values of `key` the open tasks have beyond `named` (the chip of the stack "further" says it). */
  readonly furtherCount = (key: FieldKey, named: readonly string[]): number => {
    const seen = new Set<string>();
    for (const task of this.tasks) {
      for (const v of fieldValues(task, key, this.projectOf)) if (v !== NO_VALUE && !named.includes(v)) seen.add(v);
    }
    return seen.size;
  };

  /** The engine's area groups (`area_groups` of the snapshot): a name that stands for several areas in a filter. */
  areaGroups = $derived.by((): readonly AreaGroupInfo[] => this.snapshot?.area_groups ?? this.cachedGroups);

  /** The area groups of the cached list: a group chosen before keeps its meaning until the snapshot is there. */
  cachedGroups = $state.raw<readonly AreaGroupInfo[]>([]);

  /** Whether `name` is an area group in force (no area of that name). */
  isAreaGroup(name: string): boolean {
    return isAreaGroup(name, this.areaGroups, this.allAreaNames);
  }

  /** `filter` as the list matches it: a chosen area group stands for its member areas (an area of that name wins). */
  matchFilter(filter: Filter): Filter {
    const areas = expandAreas(filter.areas, this.areaGroups, this.allAreaNames);
    const named = filter.claims.length > 0 ? { claimant: this.claimName } : {};
    return areas === filter.areas && filter.claims.length === 0 ? filter : { ...filter, areas: [...areas], ...named };
  }

  /** The areas the filter means, groups resolved: what a part of the page that reads the chosen areas compares with. */
  get matchAreas(): readonly string[] {
    return this.matchFilter(this.filter).areas;
  }

  /**
   * The area a new task or plan most likely goes to: the one area the filter means (an area group with one member
   * counts). A group is never a place to write to, so a name that is no area of the vault is not offered.
   */
  get writeArea(): string | undefined {
    const areas = this.matchAreas;
    return areas.length === 1 && this.allAreaNames.includes(areas[0] ?? '') ? areas[0] : undefined;
  }

  /**
   * The one name the finished tasks are asked for: one area, or one area group (the engine resolves it and pages its
   * members). Undefined for several names (the page filters a page of all) or for only empty groups (`NO_AREA`).
   */
  get finishedArea(): string | undefined {
    const chosen = this.filter.areas;
    if (chosen.length === 1 && this.isAreaGroup(chosen[0] ?? '')) return chosen[0];
    const areas = this.matchAreas;
    return areas.length === 1 && areas[0] !== NO_AREA ? areas[0] : undefined;
  }

  get shown(): TaskEntry[] {
    const filtered = applyFilter(this.tasks, this.matchFilter(this.filter), this.today, this.crossIndex, this.quickWinSet, this.projectOf);
    return this.sort === 'default' ? filtered : applyOrder(filtered, this.#order);
  }

  /**
   * What the list shows, in the order of its rows: `shown`, with the tasks of each area together when the list groups
   * by area (the order of the engine stays inside each area). The keys of the list and its export go along these rows.
   */
  get listed(): readonly TaskEntry[] {
    return this.groupAreas ? groupedByArea(this.shown) : this.shown;
  }

  /** The open tasks a saved view shows: its selection found the way the list finds its filter. */
  tasksOfView(view: SavedView): TaskEntry[] {
    const tasks = applyFilter(this.tasks, this.matchFilter(filterOfSelect(view.select)), this.today, this.crossIndex, this.quickWinSet, this.projectOf);
    // A view that asks for the learning tasks by name (its selection names the tag `learning`) keeps them.
    return withoutLearning(tasks, this.learningHidden && !(view.select.tags ?? []).includes(LEARNING));
  }

  /**
   * The values of the derived fields of a grouping that the task entry does not hold: `cross` (whether the task connects
   * areas) is the engine's `tasks.links` - `several` for a task it names among those that touch two or more areas;
   * `project` is the project of the task's plan, or its own (the entry holds only its own: `projectOf`, the rule of the
   * engine's `projects.project_of`).
   */
  readonly derivedValues: Derived = (task, field) => {
    if (field === 'project') {
      const project = this.projectOf(task);
      return project === undefined || project === '' ? [] : [project];
    }
    if (field !== 'cross') return undefined;
    const touched = this.groupCrossIndex.get(task.id);
    return [touched && touched.size >= 2 ? 'several' : 'one'];
  };

  /**
   * The areas of the tasks for the groups of a view: while the links of a new state are on their way (after every write),
   * those of the last state stand in, so that a task does not jump to `one` and back; the connections themselves show
   * no older state as the current one (`crossIndex`).
   */
  private groupCrossIndex = $derived.by(() => (this.linksPending && this.links !== null ? indexOfLinks(this.links) : this.crossIndex));

  /** Show the tab of the views with the view `id` open. */
  openView(id: string): void {
    this.viewsState.choose(id);
    this.setView('views');
  }

  /** Show the tab of the views with `form` as a view being tried (not saved: nothing is written). */
  tryView(form: ViewForm): void {
    if (!this.can('views')) return;
    this.viewsState.try(form);
    this.viewsState.wantsFocus = true;
    this.setView('views');
  }

  /**
   * The entries "open as a view" for `select` (named `title`) of the context menu (`lib/context.ts`). Without views
   * (an older engine) or before the fields of the engine are read there are none, and the browser's menu stays.
   */
  viewMenuEntries(title: string, select: Partial<ViewSelect>): MenuItem[] {
    if (this.phase !== 'ready' || !this.can('views') || !this.can('groupings')) return [];
    const fields = (this.viewsState.groupingsShown?.fields.map((f) => f.field) ?? []).filter(isViewField);
    const t = (key: Key) => translate(this.lang, key);
    return viewMenuItems(
      title,
      { ...emptySelect(), ...select },
      fields,
      {
        open: t('views.menu.open'),
        columns: t('views.display.columns'),
        list: t('views.display.list'),
        matrix: t('views.display.matrix'),
        groupBy: t('views.form.group_by'),
        field: (field) => t(`views.field.${field}` as Key),
      },
      (form) => this.tryView(form),
    );
  }

  /** The named lists of the vault the hub reads. */
  get lists(): NamedList[] {
    return savedLists.read(this)[vaultKey(this.vaultList?.active)] ?? [];
  }

  /** The named list that is exactly the filter and the order shown now, if any. */
  get shownList(): NamedList | undefined {
    return activeListOf(this.lists, this.filter, this.sort);
  }

  /** Keep the filter and the order shown now under `name` (a list of that name is replaced). Says what came of it. */
  saveList(name: string): 'saved' | 'bad_name' | 'full' | 'wait' {
    // The lists belong to the vault the hub reads: until it has named it (or said it has none) they would be
    // kept under no name and not be found again.
    if (this.#hubVault === undefined) {
      this.say('error', this.vaultsFailed ? 'lists.wait_failed' : 'lists.wait');
      return 'wait';
    }
    const clean = cleanName(name);
    if (clean === null) {
      this.say('error', 'lists.bad_name');
      return 'bad_name';
    }
    const key = vaultKey(this.vaultList?.active);
    const list = makeList(clean, this.filter, this.sort);
    let full = false;
    savedLists.change(this, (all) => {
      const lists = withList(all[key] ?? [], list);
      full = lists === null;
      return lists === null ? all : { ...all, [key]: lists };
    });
    if (full) {
      this.say('error', 'lists.full');
      return 'full';
    }
    this.say('ok', 'lists.saved', { name: clean });
    return 'saved';
  }

  /**
   * Show what the list `name` names: its whole filter, its search words with it (a list kept before lists held them
   * leaves the search words as they are), and its order.
   */
  applyList(name: string): void {
    const list = this.lists.find((l) => l.name === name);
    if (!list) return;
    const before = this.filter.query;
    this.filter = filterOfList(list, this.filter);
    if (this.filter.query !== before) this.scheduleTextSearch(this.filter.query, 0);
    this.setSort(list.sort);
  }

  /**
   * Show what a list of the engine names: its filter (the search words stay) and its order. What the page cannot say
   * of it is told, so nobody takes the list for more than it shows.
   */
  applyEngineList(name: string): void {
    const list = this.engineLists.find((l) => l.name === name);
    if (!list) return;
    const applied = fromEngineList(list, this.tasks, { quickWins: this.quickWinSet !== undefined });
    this.filter = { ...applied.filter, query: this.filter.query };
    this.setSort(applied.sort);
    if (applied.unsupported.length > 0) {
      this.say('error', 'lists.engine_partial', { name, words: applied.unsupported.join(', ') });
    }
    // A list that sums its tasks up by area is shown where the engine's sums are: the areas of the statistics.
    if (applied.groupBy === 'area' && this.can('list_query')) this.setView('statsareas');
  }

  /** Ask for the ranges of the fields, once. A hub or an engine that cannot say keeps the defaults of `fields.ts`. */
  async loadEnums(): Promise<void> {
    if (this.#enumsAsked) return;
    this.#enumsAsked = true;
    try {
      void this.readAutostart();
      // Whether the Help menu offers the installation (a hub that runs from a download); the web variant has no hub.
      if (this.env.mode !== 'web') void this.setupState.load();
      void this.readKeepRunning();
      void this.readEngineVars();
      void this.readReading();
      void this.readMailAccount();
      void this.readHubControl();
      void this.readAiDesktop();
      this.ranges = rangesOf((await this.env.hub.enums()).enums);
    } catch (error) {
      // A session that is gone asks again after the next pairing; any other failure keeps the defaults.
      if (error instanceof ApiError && error.status === 401) this.#enumsAsked = false;
    }
  }

  /** Ask the engine for its lists. A hub or an engine without them shows none; that is no failure to tell. */
  async loadEngineLists(): Promise<void> {
    // Once for this page: the lists of the editor change when somebody saves one there, not with every write.
    if (this.#engineListsAsked) return;
    if (!this.can('lists')) {
      this.engineLists = [];
      return;
    }
    this.#engineListsAsked = true;
    try {
      this.engineLists = (await this.env.hub.lists()).lists;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        this.#engineListsAsked = false;
        return;
      }
      this.engineLists = [];
    }
  }

  deleteList(name: string): void {
    const key = vaultKey(this.vaultList?.active);
    if (withoutList(this.lists, name).length === this.lists.length) return;
    savedLists.change(this, (all) => {
      const { [key]: mine = [], ...others } = all;
      const lists = withoutList(mine, name);
      return lists.length === 0 ? others : { ...others, [key]: lists };
    });
    this.say('ok', 'lists.deleted', { name });
  }

  /** Show the list in another order of the engine. The order is asked for at once; until it is there the plan's order stands. */
  setSort(word: SortWord): void {
    if (word === this.sort) return;
    this.sort = word;
    this.#order = null;
    safe(() => this.env.prefs.setItem('tasks-desktop.sort', word));
    void this.readOrder();
  }

  /** Ask the engine for the ids in the order of `sort`. A failure puts the list back in the plan's order and says so. */
  private async readOrder(): Promise<void> {
    const word = this.sort;
    if (word === 'default') {
      this.#order = null;
      return;
    }
    const seq = ++this.#orders;
    try {
      const { ids } = await this.env.hub.order(word);
      if (seq === this.#orders && word === this.sort) this.#order = orderOf(ids);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      if (seq !== this.#orders) return;
      this.sort = 'default';
      this.#order = null;
      safe(() => this.env.prefs.setItem('tasks-desktop.sort', 'default'));
      this.tell('error', 'sort.failed');
    }
  }

  get areaNames(): string[] {
    return [...new Set(this.tasks.map((t) => t.area))];
  }

  /** Every area of the vault, also one that has no open task (a task may be put there). */
  get allAreaNames(): string[] {
    return [...new Set([...this.hubAreas.map((a) => a.name), ...this.areaNames])];
  }

  get selected(): TaskEntry | null {
    return this.tasks.find((t) => t.id === this.selectedId) ?? null;
  }

  // ── preferences ───────────────────────────────────────────────────────

  /** Switches the language once its words are loaded (at once when they are there); a failed load keeps the language. */
  private readonly switchLang = langSwitcher((lang) => this.prefs.setLang(lang));

  setLang(lang: Lang): Promise<void> {
    return this.switchLang(lang).then(() => this.loadHints(), () => this.say('error', 'lang.failed'));
  }

  setShortcuts(on: boolean): void {
    this.prefs.setShortcuts(on);
  }

  // ── writing ───────────────────────────────────────────────────────────

  /** The id of a request of this page (a write, a dry run). */
  opId(): string {
    this.opCount += 1;
    return `ui-${this.env.now().toString(36)}-${this.opCount}`;
  }

  say(kind: Toast['kind'], key: string, params: Record<string, string | number> = {}, undo?: Op[]): void {
    const text = translate(this.lang, key as Key, params);
    this.toast = { kind, text, ...(undo ? { undo } : {}) };
  }

  #sayReadOnly(): void {
    this.toast = { kind: 'error', text: this.readOnlyWhy.refused };
  }

  dismissToast(): void {
    this.toast = null;
  }

  openMessages(): void {
    this.messagesOpen = true;
  }

  closeMessages(): void {
    this.messagesOpen = false;
  }

  /** Empty the history of the messages (the one shown stays). */
  clearMessages(): void {
    this.messageLog = [];
  }

  openCapture(title = '', area?: string, fill: CaptureFill = {}): void {
    if (this.phase !== 'ready') return;
    // Nothing could be created: said at once, not after the form was filled in.
    if (this.refusedReadOnly()) return;
    this.captureTitle = title;
    this.captureArea = area;
    this.captureFill = fill;
    this.capturing = true;
  }

  closeCapture(): void {
    this.capturing = false;
  }

  /** Remember the zoom and the grouping of the timeline. */
  setTimelinePrefs(prefs: TimelinePrefs): void {
    this.timelinePrefs = prefs;
    safe(() => this.env.prefs.setItem('tasks-desktop.timeline', JSON.stringify(prefs)));
  }

  /** Remember the period and the step of the view of the finished tasks. */
  setTaskCalendarPrefs(prefs: TaskCalendarPrefs): void {
    this.taskCalendarPrefs = prefs;
    safe(() => this.env.prefs.setItem('tasks-desktop.task-calendar', JSON.stringify(prefs)));
  }

  setWorktimeSpan(span: WorktimeSpan): void {
    this.worktimeSpan = span;
    safe(() => this.env.prefs.setItem('tasks-desktop.worktime', span));
  }

  /**
   * The calendar shows the private study time (capability `time_study`). Off until the person switches it on or enters
   * some; kept per vault, as only one of them may hold it.
   */
  studyShown = $state(false);
  setStudyShown(on: boolean): void {
    this.studyShown = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.calendar-study', on ? 'on' : 'off'));
  }

  setMachine(choice: string): void {
    this.machine = parseMachineChoice(choice);
    safe(() => this.env.prefs.setItem('tasks-desktop.machine', this.machine));
  }

  setMachineOpen(open: boolean): void {
    this.machineOpen = open;
    safe(() => this.env.prefs.setItem('tasks-desktop.machine-open', open ? 'open' : 'closed'));
  }

  /** What the page calls a machine: the name given here, else its own. */
  machineLabel(name: string): string {
    return labelFor(this.machineLabels, name);
  }

  setMachineLabel(name: string, label: string): void {
    this.machineLabels = withLabel(this.machineLabels, name, label);
    safe(() => this.env.prefs.setItem('tasks-desktop.machine-names', serializeLabels(this.machineLabels)));
  }

  /** The `machine` of a question about finished tasks: empty for all, and where the engine knows no machines. */
  machineScope(): { machine?: string[] } {
    return this.can('machines') ? machineQuery(this.machine) : {};
  }

  setFinishedPrefs(prefs: FinishedPrefs): void {
    this.finishedPrefs = prefs;
    safe(() => this.env.prefs.setItem('tasks-desktop.finished', JSON.stringify(prefs)));
  }

  /** The finished tasks of the Backlogs and their figures, for the view of them. */
  /** The open plans side by side (`tasks.plan_compare`): every figure is the engine's. */
  planCompare(signal?: AbortSignal): Promise<PlanCompare> {
    return this.env.hub.planCompare(signal);
  }

  /** How one plan grew, day by day (`tasks.plan_history`): every figure is the engine's. */
  planHistory(id: string, signal?: AbortSignal): Promise<PlanHistory> {
    return this.env.hub.planHistory(id, signal);
  }

  /** How fresh the claims of other machines are: asked while somebody looks, on the clock of the page. */
  readonly claimsFresh = new ClaimsFresh({
    now: () => this.env.now(),
    asks: () =>
      this.phase === 'ready' &&
      this.sessionHeld &&
      this.env.mode !== 'web' &&
      this.capabilities?.includes('claims_refresh') === true &&
      (this.env.visible?.() ?? true),
    ask: () => this.env.hub.claimsRefresh(),
  });

  /** Where the releases of the plans and projects stand (`tasks.release_state`): every state is the engine's. */
  releaseState(signal?: AbortSignal): Promise<ReleaseState> {
    return this.env.hub.releaseState(signal);
  }

  /** The open learning paths with their progress (`tasks.paths`): every figure is the engine's. */
  paths(signal?: AbortSignal): Promise<Paths> {
    return this.env.hub.paths(signal);
  }

  /** For every running learning path the next points to learn (`tasks.learn_next`): the engine chooses (WEB-13). */
  learnNext(query: LearnNextQuery = {}, signal?: AbortSignal): Promise<LearnNext> {
    return this.env.hub.learnNext(query, signal);
  }

  /** The notes, links and images of the learning points of all paths (`tasks.learn_notes`): the engine searches. */
  learnNotes(query: LearnNotesQuery = {}, signal?: AbortSignal): Promise<LearnNotes> {
    return this.env.hub.learnNotes(query, signal);
  }

  /** The evidence of all learning paths (`tasks.learn_evidence`). */
  learnEvidence(query: LearnEvidenceQuery = {}, signal?: AbortSignal): Promise<LearnEvidence> {
    return this.env.hub.learnEvidence(query, signal);
  }

  /** The questions of the self checks one by one (`tasks.learn_questions`): which is due is the engine's (WEB-13). */
  learnQuestions(query: LearnQuestionsQuery = {}, signal?: AbortSignal): Promise<LearnQuestions> {
    return this.env.hub.learnQuestions(query, signal);
  }

  /** The series of the learning figures over a window (`tasks.learn_history`): every figure is the engine's. */
  learnHistory(query: LearnHistoryQuery = {}, signal?: AbortSignal): Promise<LearnHistory> {
    return this.env.hub.learnHistory(query, signal);
  }

  /** The decisions of the sessions (`tasks.decisions`). */
  decisions(query: { area?: string; since?: string } = {}, signal?: AbortSignal): Promise<Decisions> {
    return this.env.hub.decisions(query, signal);
  }

  /** The fields of knowledge with their stages and the scale (`tasks.competences`). */
  competences(query: { area?: string; areas?: string } = {}, signal?: AbortSignal): Promise<Competences> {
    return this.env.hub.competences(query, signal);
  }

  /**
   * The learning paths with every level of each (`tasks.paths` with `levels`, capability `paths_levels`), the finished
   * ones too where the engine has `requires`: the badges and the rewards of all paths.
   */
  pathsWithLevels(signal?: AbortSignal): Promise<Paths> {
    return this.env.hub.pathsWithLevels(signal, this.can('requires'));
  }

  /** Every learning path for the competence map: the open ones, and the finished ones where the engine has `requires`. */
  pathsForMap(signal?: AbortSignal): Promise<Paths> {
    return this.env.hub.paths(signal, this.can('requires'));
  }

  /**
   * The icons of the open learning paths by id: the second step of an item's icon (its own, its path's, its
   * category's; lib/icons.ts). Read once when an item asks (`wantPathIcons`), and each time the paths view reads the
   * list (`rememberPaths`).
   */
  pathIcons = $state<ReadonlyMap<string, PathEntry['icon']>>(new Map());
  #pathIconsAsked = false;

  /** Read the icons of the paths, once: an item of a learning point is shown. */
  wantPathIcons(): void {
    if (this.#pathIconsAsked || !this.can('paths')) return;
    this.#pathIconsAsked = true;
    void this.paths()
      .then((doc) => this.rememberPaths(doc.items))
      .catch(() => {
        this.#pathIconsAsked = false;
      });
  }

  /** The list of the paths as it was read: their icons for the inheritance. */
  rememberPaths(items: readonly Pick<PathEntry, 'id' | 'icon'>[]): void {
    this.pathIcons = new Map(items.map((p) => [p.id, p.icon]));
  }

  /** One learning path with its tree (`tasks.path`): the states, the progress and the derived state are the engine's. */
  path(id: string, signal?: AbortSignal): Promise<PathDocument> {
    return this.env.hub.path(id, signal);
  }

  /** The milestones of the vault or of `area` (`tasks.milestones`): their progress and state are the engine's. */
  milestones(area?: string, signal?: AbortSignal): Promise<Milestones> {
    return this.env.hub.milestones(area === undefined ? {} : { area }, signal);
  }

  /** One milestone with its members and its history (`tasks.milestone`). */
  milestone(id: string, signal?: AbortSignal): Promise<MilestoneDocument> {
    return this.env.hub.milestone(id, signal);
  }

  /** The learning tree of an open task (`tasks.task_tree`): its points, progress and version are the engine's. */
  taskTree(id: string, signal?: AbortSignal): Promise<TaskTree> {
    return this.env.hub.taskTree(id, signal);
  }

  finished(query: FinishedQuery, signal?: AbortSignal): Promise<Finished> {
    return this.env.hub.finished(query, signal);
  }

  machines(query: { since?: string; until?: string }): Promise<Machines> {
    return this.env.hub.machines(query);
  }

  /**
   * How many finished tasks have commits whose CI has no verdict yet or a red one (`ci: pending|red`), as the engine
   * counts them (capability `finished_ci`); null while not known or when the engine cannot say.
   */
  ciOpen = $state<number | null>(null);
  #ciReads = 0;

  /**
   * Grows by one with every `finished` event: the finished tasks (the Backlogs) changed, which the snapshot does not
   * hold (`set ci=green` on a finished task moves no revision). What shows them asks again on it.
   */
  finishedTick = $state(0);

  /**
   * Grows by one when the calendar entries on disk (`<area>/TIME`, `<area>/STUDY`) may have changed: the `time` event of
   * the hub, a resync, a stream that came back. They are in no revision, so what shows them asks again on it.
   */
  timeTick = $state(0);
  #streamOpened = false;

  /** Ask the engine again for `ciOpen`; an older answer that comes later is dropped. */
  async readCiOpen(): Promise<void> {
    if (!this.can('finished') || !this.can('finished_ci')) {
      this.ciOpen = null;
      return;
    }
    const mine = ++this.#ciReads;
    try {
      const doc = await this.env.hub.finished({ ci: CI_OPEN, limit: 1, ...this.machineScope() });
      if (mine === this.#ciReads) this.ciOpen = doc.total;
    } catch {
      if (mine === this.#ciReads) this.ciOpen = null;
    }
  }

  /** The finished tasks whose CI is open or red, from the overview: the view Done opens with that filter. */
  showCiOpen(): void {
    this.finishedStartCi = true;
    this.setView('done');
  }

  /** Whether the engine can do `capability`; true while it has not said (the cached list is shown first). */
  can(capability: string): boolean {
    return this.capabilities === null || this.capabilities.includes(capability);
  }

  /** May the id of this task be kept in the browser? The class of its area decides, as for the cache. */
  private mayRemember(id: string): boolean {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) return false;
    return this.mayRememberArea(task.area);
  }

  /** May a name of this area (an id under it) be kept in the browser? Its class decides, as for the cache. */
  private mayRememberArea(area: string | undefined): boolean {
    return area !== undefined && cacheableClass(this.hubAreas.find((a) => a.name === area)?.data_class);
  }

  openConflicts(): void {
    this.conflictsState.show();
  }

  closeConflicts(): void {
    this.conflictsState.hide();
  }

  /** The way the conflict center shows its list, kept in this browser. */
  setConflictMode(mode: ConflictMode): void {
    this.conflictsState.setMode(mode);
  }

  /** Let a refused change go. */
  discardConflict(key: string): void {
    this.conflictsState.discard(key);
  }

  discardAllConflicts(): void {
    this.conflictsState.discardAll();
  }

  /**
   * Try a refused change again, on the version the task has now (the person has seen both and chose). It leaves the
   * list first; a second refusal puts it back as a new entry.
   */
  async retryConflict(key: string): Promise<void> {
    const conflict = this.conflictsState.find(key);
    // Not now (a write is under way, or the page is not connected): the entry stays, nothing is lost.
    if (!conflict || this.saving || this.phase !== 'ready') return;
    const op =
      conflict.op.op === 'contact_set'
        ? (await import('./contactConflicts')).contactRetryOp(conflict, this.conflictContacts[conflict.id] ?? undefined)
        : retryOp(conflict, this.tasks.find((t) => t.id === conflict.id));
    if (op === null) return;
    this.conflictsState.discard(key);
    await this.write([op]);
  }

  openPalette(): void {
    if (this.phase !== 'ready') return;
    this.palette = true;
    // The palette names the saved views: read them again when the vault changed since (they are read on a new state
    // only while their tab is shown).
    if (this.can('views') && this.viewsBehind()) void this.readViews();
  }

  closePalette(): void {
    this.palette = false;
  }

  /**
   * Remember that `key` (an action, or the task `taskId`) was chosen. A task is remembered only when its area
   * may be put in the browser: the id of a private or unclassified task would lie in the profile otherwise
   * (rules WEB-17 and SRV-21).
   */
  chose(key: string, taskId?: string): void {
    if (taskId !== undefined && !this.mayRemember(taskId)) return;
    // An action of a saved view names the view's id, and so its area: kept only for an area that may be kept.
    if (key.startsWith(VIEW_ACTION) && !this.mayRememberArea(areaOfId(key.slice(VIEW_ACTION.length)))) return;
    this.frecency = bumped(this.frecency, key, Date.now());
    safe(() => this.env.prefs.setItem('tasks-desktop.frecency', JSON.stringify(this.frecency)));
  }

  openPlanWizard(
    kind: PlanKind = 'plan',
    project = '',
    opts: { area?: string; then?: (id: string) => void } = {},
  ): void {
    if (this.refusedReadOnly()) return;
    if (this.phase !== 'ready' || !this.can(kind === 'project' ? 'project_new' : 'plan_new')) return;
    this.planningKind = kind;
    this.planningProject = kind === 'plan' ? project : '';
    this.planningArea = opts.area;
    this.planningThen = opts.then ?? null;
    this.planning = true;
  }

  /**
   * What finishing a plan or a project by hand would do: a dry run of `plan_close` / `project_close`. `holding` names
   * what keeps it open (the engine refuses then); nothing is written.
   */
  async previewClose(kind: 'plan' | 'project', id: string): Promise<ClosePreview> {
    if (this.readOnly || !this.can(kind === 'plan' ? 'plan_close' : 'project_close')) return { kind: 'unknown' };
    try {
      const result = await this.env.hub.ops({
        client_op_id: this.opId(),
        dry_run: true,
        ops: [{ op: kind === 'plan' ? 'plan_close' : 'project_close', id }],
      });
      const entry = result.results[0];
      if (entry?.ok) return { kind: 'ok', ...(entry.paths_open ? { paths: entry.paths_open } : {}) };
      const holding = (entry?.error?.details as { holding?: unknown } | undefined)?.holding;
      if (Array.isArray(holding)) return { kind: 'holding', ids: holding.filter((x): x is string => typeof x === 'string') };
      return { kind: 'refused', message: entry?.error?.message ?? '' };
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) return { kind: 'refused', message: error.message };
      return { kind: 'unknown' };
    }
  }

  /**
   * Finish a plan or a project by hand. There is no way back to offer (the engine moves the file and has no inverse for
   * it); a project that the last plan takes with it is said.
   */
  async closePlanFile(kind: 'plan' | 'project', id: string): Promise<boolean> {
    if (!this.can(kind === 'plan' ? 'plan_close' : 'project_close')) return false;
    const result = await this.write([{ op: kind === 'plan' ? 'plan_close' : 'project_close', id }], {
      undoable: false,
      onAnswer: (answer) => {
        const entry = answer.results[0];
        const project = kind === 'plan' ? entry?.projects_closed?.[0] : undefined;
        const paths = entry?.paths_open?.join(', ');
        if (!entry?.ok || (project === undefined && paths === undefined)) return false;
        if (paths === undefined) this.say('ok', 'project.closed_with', { project: project! });
        else if (project === undefined) this.say('ok', 'project.closed_paths', { paths });
        else this.say('ok', 'project.closed_with_paths', { project, paths });
        return true;
      },
    });
    return result?.results.every((r) => r.ok) ?? false;
  }

  /** Show the page of project `id` in the plan view (`''`: the plan view as it was, no project). */
  openProject(id: string): void {
    this.projectChoice = id;
    this.planChoice = '';
    this.setView('plan');
  }

  /**
   * The point of a learning path the view of the paths shows and focuses once the path is read (its key or
   * `#<index>`), then forgets; null: none.
   */
  pathPoint = $state<string | null>(null);

  /** Show learning path `id` in the view of the paths; with `point` (its key or `#<index>`) that point of it. */
  openPath(id: string, point?: string): void {
    this.pathChoice = id;
    this.pathPoint = point ?? null;
    this.setView('paths');
  }

  /** Show plan `id` in the plan view; the project page gives way to it. */
  openPlan(id: string): void {
    this.planChoice = id;
    this.setView('plan');
  }

  /**
   * Change the frontmatter of an open plan (`plan_set`) or project (`project_set`) on the version the snapshot shows
   * (`if_match`: a file changed meanwhile is a conflict, never overwritten): `null` removes a key. The engine
   * judges the change (a project it does not know, a stage the project does not name) and refuses it with the reason;
   * what went through can be taken back (its `inverse`, on the version the change left).
   */
  async setPlanFile(kind: 'plan' | 'project', id: string, patch: Record<string, unknown>): Promise<boolean> {
    if (!this.can(kind === 'plan' ? 'plan_set' : 'project_set')) return false;
    // On the version shown: the snapshot names it (an older engine does not, and the write goes unguarded as before).
    const files: readonly { id: string; etag?: string }[] =
      (kind === 'plan' ? this.snapshot?.plans : this.snapshot?.projects) ?? [];
    const etag = files.find((f) => f.id === id)?.etag;
    const result = await this.write([
      { op: kind === 'plan' ? 'plan_set' : 'project_set', id, patch, ...(etag ? { if_match: etag } : {}) },
    ]);
    return result?.results.every((r) => r.ok) ?? false;
  }

  closePlanWizard(): void {
    this.planningThen = null;
    this.planning = false;
  }

  // ── meetings (concept 7.1, 7.2) ──────────────────────────────────────────────────────────────────────────────────

  /** The form of a new meeting while it is open: what it starts from (the fields, or the proposal of a quick line). */
  meetingDraft = $state<MeetingForm | null>(null);
  /** The words of the quick line the engine could not read (`problems`), shown in the form; and whether it took today. */
  meetingNotes = $state<{ problems: string[]; assumedDay: boolean }>({ problems: [], assumedDay: false });
  /** The meeting whose page is open. */
  meetingOpen = $state<string | null>(null);

  /** The engine can read and make meetings: the form, the page and the section of the task are offered. */
  get canMeetings(): boolean {
    return this.can('meetings') && this.can('meeting');
  }
  get canMakeMeetings(): boolean {
    return this.canMeetings && this.can('meeting_ops') && !this.readOnly;
  }

  /** Now, in milliseconds, by the clock of the page (a test stands it still). */
  nowMs(): number {
    return this.env.now();
  }

  /** The wall time of now, `YYYY-MM-DDTHH:MM`, of this machine. */
  private wallNow(): string {
    return wallTime(this.env.now());
  }

  /** The area a meeting for `tasks` goes to: the first task's, else the one area chosen, else the first one. */
  private meetingArea(tasks: readonly string[], area?: string): string {
    return area ?? (tasks[0] ? areaOfId(tasks[0]) : undefined) ?? this.writeArea ?? [...this.allAreaNames][0] ?? '';
  }

  /** Open the form of a new meeting, for the tasks named (the task of a detail is filled in). */
  openMeetingForm(opts: MeetingFill = {}): void {
    if (this.refusedReadOnly()) return;
    if (this.phase !== 'ready' || !this.canMakeMeetings) return;
    const tasks = opts.tasks ?? [];
    this.meetingNotes = { problems: [], assumedDay: false };
    const form = emptyMeetingForm(this.meetingArea(tasks, opts.area), this.wallNow(), tasks);
    // The calendar opens it on the day (and the time, the length) the person pointed at.
    if (opts.date !== undefined) form.date = opts.date;
    if (opts.time !== undefined) form.time = opts.time;
    if (opts.duration !== undefined) form.duration = opts.duration;
    if (opts.allDay === true) form.allDay = true;
    if (opts.title !== undefined) form.title = opts.title;
    if (opts.online !== undefined) form.online = opts.online;
    if (opts.source !== undefined) form.source = opts.source;
    this.meetingDraft = form;
  }

  /**
   * The quick capture (concept 5.4): the engine reads the line into a proposal, and the form opens with it. Nothing is
   * written until the person makes the meeting there.
   */
  async quickMeeting(line: string): Promise<void> {
    if (this.refusedReadOnly()) return;
    if (this.phase !== 'ready' || !this.canMakeMeetings || !this.can('meeting_parse')) return;
    try {
      const proposal = await this.env.hub.meetingParse(line);
      const tasks = (proposal.fields.tasks ?? []).filter((id) => typeof id === 'string');
      const base = emptyMeetingForm(this.meetingArea(tasks), this.wallNow());
      this.meetingNotes = { problems: [...proposal.problems], assumedDay: proposal.assumed.includes('date') };
      this.meetingDraft = formOfProposal(base, proposal);
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) this.say('error', 'meeting.quick.refused', { message: error.message });
      else this.say('error', 'write.failed', { code: error instanceof ApiError ? error.code : 'offline' });
    }
  }

  closeMeetingForm(): void {
    this.meetingDraft = null;
  }

  /**
   * What the meeting of the form would be called, or why the engine would refuse it: a dry run of `meeting_new`
   * (nothing is written). The rules of a meeting stay the engine's.
   */
  async previewMeeting(form: MeetingForm, signal?: AbortSignal): Promise<MeetingPreview> {
    if (form.title.trim() === '' || form.area === '' || this.readOnly) return { kind: 'unknown' };
    try {
      const result = await this.env.hub.ops({ client_op_id: this.opId(), dry_run: true, ops: [meetingNewOp(form, this.lang)] }, signal);
      const entry = result.results[0];
      if (entry?.ok && typeof entry.id === 'string') return { kind: 'ok', id: entry.id };
      return { kind: 'refused', message: entry?.error?.message ?? '' };
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) return { kind: 'refused', message: error.message };
      return { kind: 'unknown' };
    }
  }

  /** The engine keeps which appointment of another program a meeting was made from, and finds it again. */
  get canTakeMeetings(): boolean {
    return this.canMakeMeetings && this.can('meeting_source');
  }

  /**
   * The meeting that was made from appointment `source` (`<uid>:<day>`), anywhere in the vault, or null. The engine is
   * asked with a dry run of `meeting_new`: it answers `exists` and names the meeting. An answer that says neither is
   * null as well: the form asks again before anything is written.
   */
  async meetingOfSource(source: string, date: string): Promise<string | null> {
    if (!this.canTakeMeetings) return null;
    const op = meetingNewOp({ ...emptyMeetingForm(this.meetingArea([]), this.wallNow()), title: 'x', date, allDay: true, source }, this.lang);
    try {
      const result = await this.env.hub.ops({ client_op_id: this.opId(), dry_run: true, ops: [op] });
      const error = result.results[0]?.error;
      const id = error?.code === 'exists' ? (error.details as { id?: unknown } | undefined)?.id : undefined;
      return typeof id === 'string' ? id : null;
    } catch {
      return null;
    }
  }

  /** The service of a meeting address in the engine's words (`online_service` of `meeting_parse`), or null. */
  async meetingService(online: string, signal?: AbortSignal): Promise<string | null> {
    if (!this.can('meeting_parse') || online.trim() === '' || /\s/.test(online.trim())) return null;
    try {
      const proposal = await this.env.hub.meetingParse(online.trim(), signal);
      return proposal.fields.online !== undefined ? (proposal.online_service ?? null) : null;
    } catch {
      return null;
    }
  }

  /**
   * Make the meeting of the form, then write its participants into `## Teilnehmer` and attach what the form gathered
   * (the first image as its cover, when asked); its page opens. The id is the one the engine gave (another than the dry run's when the name was taken meanwhile).
   */
  async createMeeting(
    form: MeetingForm,
    files: readonly File[] = [],
    screenshot = false,
    coverFirst = false,
  ): Promise<string | undefined> {
    const result = await this.write([meetingNewOp(form, this.lang)], { undoable: false });
    const first = result?.results[0];
    const id = first?.ok && first.outcome === 'created' && typeof first.id === 'string' ? first.id : undefined;
    if (!id) return undefined;
    this.meetingDraft = null;
    const people = participantsText(form.participants);
    if (people !== '') {
      await this.write([{ op: 'set_section', id, heading: `## ${participantsHeading(this.lang)}`, text: people }], { undoable: false });
    }
    // the first image first, when it is to be the cover: its path is the one the engine gave it
    const image = coverFirst ? files.find((f) => kindOfFile(f) === 'image') : undefined;
    if (image) {
      const asset = await this.attachFileAsset(id, image, 'image');
      if (asset) await this.write([{ op: 'meeting_set', id, patch: { cover: asset } }], { undoable: false });
    }
    const rest = files.filter((f) => f !== image);
    if (rest.length > 0 || screenshot) await this.attachAll(id, rest, screenshot);
    this.openMeeting(id);
    return id;
  }

  /** Show the page of meeting `id`. */
  openMeeting(id: string): void {
    if (!this.canMeetings) return;
    this.meetingOpen = id;
  }

  closeMeeting(): void {
    this.meetingOpen = null;
  }

  /**
   * The meetings of task `id`, whenever they are (the engine's order: the earliest first). The task names at most 20
   * (`meetings`), so one page holds them all; a window of the engine's default (30 days back, 90 ahead) or of a year
   * would leave out a meeting the task counts. A series is listed as its occurrences: `since` reads from a later day,
   * `offset` the next page (`next_offset` of the one before).
   */
  meetingsOfTask(id: string, signal?: AbortSignal, since: string = MEETINGS_EVER.since, offset = 0): Promise<Meetings> {
    return this.env.hub.meetings(
      { task: id, since, until: MEETINGS_EVER.until, limit: 100, ...(offset > 0 ? { offset } : {}) },
      signal,
    );
  }

  /**
   * The meetings whose days touch the window `since`..`until` (days), the engine's order, all pages (100 each, at most
   * `MEETING_PAGES`: a window of the calendar holds far fewer). `total` is the engine's count of the window: more than
   * `items` when the pages ran out, and the page says that it shows only a part.
   */
  async meetingsIn(since: string, until: string, signal?: AbortSignal): Promise<MeetingWindow> {
    const items: MeetingEntry[] = [];
    let total = 0;
    let offset: number | undefined = 0;
    for (let page = 0; page < MEETING_PAGES && offset !== undefined; page += 1) {
      const answer: Meetings = await this.env.hub.meetings({ since, until, limit: 100, offset }, signal);
      items.push(...answer.items);
      total = answer.total;
      offset = answer.next_offset;
    }
    return { items, total: offset === undefined ? items.length : Math.max(total, items.length + 1) };
  }

  /**
   * Put a meeting on another time (`meeting_set` on the version the calendar showed: another change in between is
   * refused by the engine and said). `patch` is the one of `movePatch`. True when it was written. The toast offers the
   * way back: the engine's inverse puts the old date, time, end and duration back.
   */
  async moveMeeting(m: Pick<MeetingEntry, 'id' | 'etag'>, patch: Record<string, unknown>): Promise<boolean> {
    if (!this.can('meeting_ops')) return false;
    const result = await this.write([{ op: 'meeting_set', id: m.id, patch, ...(m.etag ? { if_match: m.etag } : {}) }]);
    return result?.results.every((r) => r.ok) === true;
  }

  // ── calendar entries that are no meetings (capabilities `time_entries`, `time_ops`) ──

  /** The engine reads calendar entries: the calendar offers the layer "time". */
  get canTimeEntries(): boolean {
    return this.can('time_entries');
  }
  /** The engine writes them, and this hub may write. */
  get canEditTime(): boolean {
    return this.canTimeEntries && this.can('time_ops') && !this.readOnly;
  }
  /** The engine keeps an entry with a beginning and no end ("end open", way B of 2026-12-16) and counts it up to now. */
  get canOpenTime(): boolean {
    return this.canEditTime && this.can('time_open_entries');
  }
  /** The engine reads a log line and says in a dry run what it would do (capability `time_log_entry`). */
  get canLogTime(): boolean {
    return this.canEditTime && this.can('time_log_entry');
  }
  /** The engine keeps an entry of which only the end is known ("beginning open"); it counts no minute. */
  get canOpenStart(): boolean {
    return this.canEditTime && this.can('time_open_start');
  }

  /** The engine keeps private study time beside the work time (`<area>/STUDY/`): the calendar offers it as a layer. */
  get canStudyTime(): boolean {
    return this.canTimeEntries && this.can('time_study');
  }
  /** An entry can name the learning path it was spent on, or a point of it. */
  get canPathTime(): boolean {
    return this.canTimeEntries && this.can('time_path') && this.can('paths');
  }

  /** The hub can write the entries as a calendar file on its machine: the engine makes the text, and there is a hub. */
  get canExportTime(): boolean {
    return this.canTimeEntries && this.can('time_export_ics') && this.onMachine('folders') && !this.readOnly;
  }
  /** The engine writes the meetings, the tasks with a date and the private study time as calendars of their own, too. */
  get canExportCalendars(): boolean {
    return this.canExportTime && this.can('time_export_calendars');
  }
  /** Where the file of a calendar goes and what the last writing did; null: the hub could not say. */
  timeExport(calendar?: TimeCalendar): Promise<TimeExportState | null> {
    return this.env.hub.timeExport(calendar);
  }
  /** Change that, or have the file written; fails with what the hub said. */
  setTimeExport(order: TimeExportOrder, calendar?: TimeCalendar): Promise<TimeExportState> {
    return this.env.hub.setTimeExport(order, calendar);
  }
  /** The same calendar under an address of this PC (`lib/timeFeed`); null: the hub has none or could not say. */
  timeFeed(calendar?: TimeCalendar): Promise<TimeFeedState | null> {
    return this.env.hub.timeFeed(calendar);
  }
  /** Change that, or have the address told; fails with what the hub said. */
  setTimeFeed(order: TimeFeedOrder, calendar?: TimeCalendar): Promise<TimeFeedState> {
    return this.env.hub.setTimeFeed(order, calendar);
  }

  /**
   * Calendars of other programs can be shown: the engine reads them, and there is a hub (a file, a link) or a browser
   * that keeps a chosen file (`calendar_files`, the web variant).
   */
  get canCalendars(): boolean {
    return this.can('time_read_ics') && (this.hasHub || this.can('calendar_files'));
  }
  /** The calendars this PC has for the vault; null: the hub could not say. */
  calendars(): Promise<CalendarsState | null> {
    return this.env.hub.calendars();
  }
  /** Add or take away one; fails with what the hub said. */
  setCalendars(order: CalendarOrder): Promise<CalendarsState> {
    return this.env.hub.setCalendars(order);
  }
  /** Their events in a window of days, by the clock of this page; nothing of them is written anywhere. */
  calendarEvents(from: string, to: string, refresh: boolean, signal?: AbortSignal): Promise<ForeignRead> {
    const tz = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return this.env.hub.calendarEvents({ from, to, tz, refresh }, signal);
  }

  /** The form of an entry while it is open: what it starts from, and the entry it changes (none: a new one). */
  timeDraft = $state<{ form: TimeEntryForm; entry: TimeEntryItem | null; near: TimeNear | null; origin: TimeOrigin | null } | null>(null);
  /** The import of a `time-blocks/1` file is open. */
  timeImportOpen = $state(false);

  // ── a learning path made of a draft (capability `path_from_draft`) ──
  /** The dialog "Path from a draft" is open. */
  pathDraftOpen = $state(false);

  /** The engine can make a path from a draft and this page may write. The web variant has it where its engine has it. */
  get canPathDraft(): boolean {
    return this.capabilities?.includes('path_from_draft') === true && this.can('paths') && !this.readOnly;
  }

  openPathDraft(): void {
    if (this.phase !== 'ready' || !this.canPathDraft) return;
    this.pathDraftOpen = true;
  }

  closePathDraft(): void {
    this.pathDraftOpen = false;
  }

  /**
   * The probe of a draft: the engine judges it and writes nothing. The engine's result, or null when it reached none
   * (the dialog says so). A draft over the limit is never sent.
   */
  async probePathDraft(area: string, text: string, signal?: AbortSignal): Promise<Result | null> {
    if (!this.canPathDraft || tooLargeDraft(text)) return null;
    try {
      return await this.env.hub.ops({ client_op_id: this.opId(), dry_run: true, ops: [draftOp(area, text)] }, signal);
    } catch {
      return null;
    }
  }

  /** Make the path of exactly the text that was probed; the engine judges it again and writes only when nothing is wrong. */
  createPathDraft(area: string, text: string): Promise<Result | null> {
    if (!this.canPathDraft || tooLargeDraft(text)) return Promise.resolve(null);
    return this.write([draftOp(area, text)], { undoable: false });
  }

  /** The area of the last entry written or imported in this session. */
  private lastTimeArea = $state('');

  /** The area a new entry or an import goes to first: the last one used, an area `Zeit` or `Time`, else that of a meeting. */
  get timeArea(): string {
    const names = this.allAreaNames;
    if (this.lastTimeArea !== '' && names.includes(this.lastTimeArea)) return this.lastTimeArea;
    const named = ['Zeit', 'Time'].find((n) => names.includes(n));
    return named ?? this.meetingArea([]);
  }

  /** The entries of a window of days, with the engine's sums. */
  timeEntriesIn(since: string, until: string, signal?: AbortSignal): Promise<TimeEntries> {
    return this.env.hub.timeEntries({ since, until }, signal).then((doc) => this.learnTimeBook(doc));
  }

  /**
   * The private study time of a window of days, with the engine's sums. Its lists of types say of every type that it
   * counts as no work time: true of this calendar only, so they are not kept as those of the page (`timeBook`).
   */
  studyEntriesIn(since: string, until: string, signal?: AbortSignal): Promise<TimeEntries> {
    return this.env.hub.timeEntries({ since, until, calendar: 'study' }, signal);
  }

  /** The types and categories of the entries, as the last answer of the engine named them (the fallback before one). */
  timeBook = $state<TimeBook>(FALLBACK_BOOK);

  /** Keep the lists of types of an answer (`time_types`, `time_categories`); the answer goes on unchanged. */
  private learnTimeBook<T extends { time_types?: TimeBook['types'] | undefined; time_categories?: TimeBook['categories'] | undefined }>(doc: T): T {
    const book = bookOf(doc);
    if (book !== this.timeBook && JSON.stringify(book) !== JSON.stringify(this.timeBook)) this.timeBook = book;
    return doc;
  }

  /** The engine lists the types without an entry, and says what of `time-types.json` does not hold. */
  get canTimeTypes(): boolean {
    return this.canTimeEntries && this.can('time_type_list');
  }

  /** The engine writes the types and categories of the vault itself, and this hub may write. */
  get canEditTimeTypes(): boolean {
    return this.canTimeTypes && this.can('time_types_edit') && !this.readOnly;
  }

  /** The types and categories of the entries (`tasks.time_type_list`), kept as the page's (`timeBook`). */
  timeTypes(signal?: AbortSignal): Promise<TimeTypes> {
    return this.env.hub.timeTypes(signal).then((doc) => this.learnTimeBook(doc));
  }

  /**
   * Try a change of a type or category of the vault without writing it (a dry run): the engine's entry (`affected`: what
   * counts otherwise afterwards, `error`: why not), or null when no engine answered.
   */
  async tryTimeTypes(op: Op): Promise<ResultEntry | null> {
    if (!this.canEditTimeTypes) return null;
    try {
      const result = await this.env.hub.ops({ client_op_id: this.opId(), dry_run: true, ops: [op] });
      return result.results[0] ?? null;
    } catch {
      return null;
    }
  }

  /** Write a change of a type or category of the vault; a refusal is the dialog's to say, a success has the way back on its toast. */
  async changeTimeTypes(op: Op): Promise<ResultEntry | null> {
    if (!this.canEditTimeTypes) return null;
    const result = await this.write([op], { onAnswer: (answer) => !answer.ok });
    return result?.results[0] ?? null;
  }

  /** The engine sums the entries: the view Worktime. */
  get canTimeStats(): boolean {
    return this.canTimeEntries && this.can('time_stats');
  }

  /** The figures of the entries of a window of days (`tasks.time_stats`). */
  timeStatsIn(since: string, until: string, signal?: AbortSignal): Promise<TimeStats> {
    return this.env.hub.timeStats({ since, until }, signal).then((doc) => this.learnTimeBook(doc));
  }

  /** The recorded time per learning path of a window of days (`tasks.time_by_path`, capability `time_by_path`). */
  timeByPathIn(since: string, until: string, signal?: AbortSignal): Promise<TimeByPath> {
    return this.env.hub.timeByPath({ since, until }, signal);
  }

  /**
   * Open the form of an entry: `entry` to change it, else a new one from `form`. `near` are the entries the page already
   * holds for the days on view (the form joins its neighbours with them); none given, the form asks for its day itself.
   * `origin` says which event of another calendar a new one is made from.
   */
  openTimeEntry(form: TimeEntryForm, entry: TimeEntryItem | null = null, near: TimeNear | null = null, origin: TimeOrigin | null = null): void {
    if (this.phase !== 'ready' || !this.canTimeEntries) return;
    if (entry === null && !this.canEditTime) return;
    this.timeDraft = { form, entry, near, origin };
  }

  closeTimeEntry(): void {
    this.timeDraft = null;
  }

  openTimeImport(): void {
    if (this.phase !== 'ready' || !this.canEditTime) return;
    this.timeImportOpen = true;
  }

  closeTimeImport(): void {
    this.timeImportOpen = false;
  }

  /** The pages that answered the last question for suppliers of calendar entries (none: no button). */
  timeSuppliers = $state<TimeSupplier[]>([]);
  /** The fetch from a supplier while its dialog is open, and the day the calendar showed. */
  timeFetch = $state<{ supplier: TimeSupplier; day: string } | null>(null);

  /** Ask the other pages who supplies calendar entries (only where a channel and a writable engine are). */
  async findTimeSuppliers(signal?: AbortSignal): Promise<void> {
    if (!this.env.timeSuppliers || !this.canEditTime) {
      this.timeSuppliers = [];
      return;
    }
    const found = await this.env.timeSuppliers.find(signal);
    if (!signal?.aborted) this.timeSuppliers = found;
  }

  openTimeFetch(supplier: TimeSupplier, day: string): void {
    if (this.phase !== 'ready' || !this.canEditTime) return;
    this.timeFetch = { supplier, day };
  }

  closeTimeFetch(): void {
    this.timeFetch = null;
  }

  /** Read the entries of `query` from a supplier (it asks its person first); checked like a file, or why there are none. */
  fetchTime(supplier: TimeSupplier, query: TimeQuery, signal?: AbortSignal): Promise<Fetched> {
    if (!this.env.timeSuppliers) return Promise.resolve({ ok: false, code: 'unavailable', message: '' });
    return this.env.timeSuppliers.fetch(supplier, query, signal);
  }

  /**
   * Save the form: `time_add` for a new entry, `time_set` with what changed on the version of the day file the calendar
   * read (another change in between is refused by the engine and said). True when it was written (or nothing changed).
   * A new one made from an event keeps that event's name (`origin`) while it stays on its day. Study time that was
   * written is shown: its layer goes on.
   */
  async saveTimeEntry(form: TimeEntryForm, entry: TimeEntryItem | null, origin: TimeOrigin | null = null): Promise<boolean> {
    if (!this.canEditTime) return false;
    this.lastTimeArea = form.area;
    const study = form.study === true;
    const calendar = study ? { calendar: 'study' as const } : {};
    const written = (ok: boolean): boolean => {
      if (ok && study && !this.studyShown) this.setStudyShown(true);
      return ok;
    };
    let op: Op;
    if (entry === null) {
      const from = origin !== null && origin.date === form.date ? { source: origin.source, key: origin.key } : {};
      op = { op: 'time_add', area: form.area, date: form.date, ...calendar, entry: { ...entryOf(form), ...from } };
    } else if (form.date !== entry.date || form.area !== entry.area || study !== isStudy(entry)) {
      // another day (or the other calendar) is another file: the entry moves there (added, then taken from its old day);
      // moved by hand, it keeps no source, so an import of its old day does not take it back
      const result = await this.write([
        { op: 'time_add', area: form.area, date: form.date, ...calendar, entry: entryOf(form) },
        { op: 'time_remove', id: entry.id, if_match: entry.etag },
      ]);
      return written(result?.results.every((r) => r.ok) === true);
    } else {
      const patch = patchOf(entry, form);
      if (patch === null) return true;
      op = { op: 'time_set', id: entry.id, patch, if_match: entry.etag };
    }
    const result = await this.write([op]);
    return written(result?.results.every((r) => r.ok) === true);
  }

  /** What a log line would do (a dry run of `time_log`: `logged`, or `error`), or null when no engine answered. */
  async tryTimeLog(op: Op): Promise<ResultEntry | null> {
    if (!this.canLogTime) return null;
    try {
      const result = await this.env.hub.ops({ client_op_id: this.opId(), dry_run: true, ops: [op] });
      return result.results[0] ?? null;
    } catch {
      return null;
    }
  }

  /** Write a log line; a refusal is the field's to say, a success has the way back on its toast. */
  async logTime(op: Extract<Op, { op: 'time_log' }>): Promise<ResultEntry | null> {
    if (!this.canLogTime) return null;
    this.lastTimeArea = op.area;
    const result = await this.write([op], { onAnswer: (answer) => !answer.ok });
    return result?.results[0] ?? null;
  }

  /** Remove an entry, on the version the calendar read; the toast offers the way back. */
  async removeTimeEntry(entry: TimeEntryItem): Promise<boolean> {
    if (!this.canEditTime) return false;
    const result = await this.write([{ op: 'time_remove', id: entry.id, if_match: entry.etag }]);
    return result?.results.every((r) => r.ok) === true;
  }

  /**
   * Import a `time-blocks/1` document into an area (`time_import`): `dry` is the preview, which writes nothing. The
   * engine's report, or null when no engine answered (said).
   */
  async importTime(area: string, doc: Record<string, unknown>, dry: boolean, signal?: AbortSignal): Promise<TimeImportReport | null> {
    if (!this.canEditTime) return null;
    if (!dry) this.lastTimeArea = area;
    if (!dry) {
      const result = await this.write([{ op: 'time_import', area, doc }], { undoable: false });
      const entry = result?.results[0];
      return entry?.ok ? ((entry as { report?: TimeImportReport }).report ?? null) : null;
    }
    try {
      const result = await this.env.hub.ops({ client_op_id: this.opId(), dry_run: true, ops: [{ op: 'time_import', area, doc }] }, signal);
      const entry = result.results[0];
      return entry?.ok ? ((entry as { report?: TimeImportReport }).report ?? null) : null;
    } catch {
      return null;
    }
  }

  /** Save a board of the drawing surface; the engine's entry, or null when it reached no engine (said). */
  async saveBoard(body: BoardRequest): Promise<BoardSaved | null> {
    if (this.refusedReadOnly()) return null;
    try {
      return (await this.env.hub.board(body)).results[0] ?? null;
    } catch (error) {
      this.say('error', 'write.failed', { code: error instanceof ApiError ? error.code : 'offline' });
      return null;
    }
  }

  /** The small picture of a meeting, read with the session. */
  meetingThumb(id: string): Promise<Blob | null> {
    return this.env.hub.meetingThumb(id);
  }

  /** The transcript of a meeting as text, null when it has none to read (an address, a `.docx`, no file). */
  meetingTranscript(id: string, signal?: AbortSignal): Promise<string | null> {
    return this.env.hub.meetingTranscript(id, signal);
  }

  /**
   * An image below `assets/` of a container, read with the session; null when there is none to draw, `'same'` when it
   * is unchanged since the tag `held` (the page keeps its picture).
   */
  asset(kind: AssetOwner, id: string, file: string, held?: string): Promise<AssetAnswer> {
    return this.env.hub.asset(kind, id, file, held);
  }

  /** Whether takt can open a recording: asked anew each time, as takt may be installed meanwhile. */
  async taktAvailable(signal?: AbortSignal): Promise<boolean> {
    if (import.meta.env.MODE === 'web') return false;
    try {
      return (await this.env.hub.taktAvailable(signal)).available === true;
    } catch {
      return false;
    }
  }

  /** Opens the recording in takt; false (and it says why) when the hub did not. */
  async openInTakt(kind: AssetOwner, id: string, file: string, atMs: number): Promise<boolean> {
    if (import.meta.env.MODE === 'web') return false;
    try {
      await this.env.hub.openInTakt(kind, id, file, atMs);
      return true;
    } catch (error) {
      this.say('error', 'recording.takt.failed', { why: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  /** The recordings of an item with their chapters (`tasks.chapters`), as the engine reads them. */
  chapters(id: string, signal?: AbortSignal): Promise<ChaptersDocument> {
    return this.env.hub.chapters(id, signal);
  }

  /** A part of a recording below `assets/` of a container, as the hub answers it (`lib/recordingRead.ts` joins them). */
  media(kind: AssetOwner, id: string, file: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
    return this.env.hub.media(kind, id, file, headers, signal);
  }

  /** The meetings to follow up (the tile Follow-up): over and still planned, or done without a result. */
  review = $state.raw<MeetingEntry[]>([]);

  /** Read the meetings of the last `REVIEW_DAYS` days and keep those to follow up; nothing without the meetings. */
  async loadReview(signal?: AbortSignal): Promise<void> {
    if (!this.canMeetings) {
      this.review = [];
      return;
    }
    const until = this.today;
    const back = new Date(`${until}T12:00:00Z`);
    back.setUTCDate(back.getUTCDate() - REVIEW_DAYS);
    try {
      const window = await this.meetingsIn(back.toISOString().slice(0, 10), until, signal);
      if (signal?.aborted) return;
      this.review = toReview(window.items, this.nowMs(), new Set(this.reviewDismissed()));
    } catch {
      // A read that failed keeps what was shown: the tile is a hint, not a list to trust alone.
    }
  }

  /** The meetings the person put away from the tile ("no result is fine"), kept in this browser. */
  private reviewDismissed(): string[] {
    try {
      const parsed: unknown = JSON.parse(safe(() => this.env.prefs.getItem(REVIEW_DISMISSED_KEY)) ?? '[]');
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(-REVIEW_KEEP) : [];
    } catch {
      return [];
    }
  }

  /** Put a meeting away from the tile Follow-up; nothing is written to the vault. */
  dismissReview(id: string): void {
    const kept = [...this.reviewDismissed().filter((x) => x !== id), id].slice(-REVIEW_KEEP);
    safe(() => this.env.prefs.setItem(REVIEW_DISMISSED_KEY, JSON.stringify(kept)));
    this.review = this.review.filter((m) => m.id !== id);
  }

  /** One meeting with its body and its sections. */
  readMeeting(id: string, signal?: AbortSignal): Promise<MeetingDocument> {
    return this.env.hub.meeting(id, signal);
  }

  // ── contacts (Office concept, wave 3) ─────────────────────────────────────────────────────────────────────────
  // A contact is a person of a third party: a status message, a toast or a note of the page never holds an address or a
  // number (the engine names none either); a write says "saved" and offers the way back, like any other.

  /** The form of a contact while it is open (a new one has no `id`). */
  contactDraft = $state<ContactForm | null>(null);
  /** The dialog that reads contacts from a vCard or CSV file, or writes them to one (ContactsIoDialog.svelte). */
  contactsIo = $state<'import' | 'export' | null>(null);
  /** The contact whose page is open. */
  contactOpen = $state<string | null>(null);

  /** A change on disk the snapshot does not hold (the checklists): the tab Lists reads its list again. */
  outsideTick = $state(0);

  /** The engine keeps checklists: the tab Lists is offered. */
  get canChecklists(): boolean {
    return this.can('checklists') && this.can('checklist');
  }
  /** The checklist the tab Lists shows (`_list-<slug>`); null: the first of the vault. Kept for the session of the tab. */
  checklistOpen = $state<string | null>(null);
  /** The tab Lists is asked to open its form of a new list (the menu's "New list"); the view clears it. */
  checklistAsk = $state(false);

  /** Show the tab Lists with its form of a new list open. */
  askNewChecklist(): void {
    if (this.phase !== 'ready' || !this.canChecklists || this.readOnly) return;
    this.checklistAsk = true;
    this.setView('lists');
  }

  /** The engine reads contacts: the view, the page and the form are offered. */
  get canContacts(): boolean {
    return this.can('contacts') && this.can('contact');
  }

  /** The engine lists and reads the reports and reference works: the tab Documents is offered. */
  get canReports(): boolean {
    return this.can('reports') && this.can('report');
  }

  /** Open the report or reference work `id` in its view of the tab Documents (a reference work is `<area>/ref/<name>`). */
  openReport(id: string): void {
    this.reportChoice = id;
    this.ruleChoice = '';
    this.reportFileChoice = '';
    this.setView(/^[^/]+\/ref\//.test(id) ? 'references' : 'reports');
  }

  /** Let go of the document in the reader. */
  closeReport(): void {
    this.reportChoice = '';
    this.ruleChoice = '';
    this.reportFileChoice = '';
  }

  /** Show the rule `id` (`ABC-12`) a reference of the document names in its float over the reader; '' closes it. */
  openRule(id: string): void {
    this.ruleChoice = id;
  }

  /** Show the file `path` (relative to the vault) of the document read in the reader; '' shows the text again. */
  openReportFile(path: string): void {
    this.reportFileChoice = path;
  }

  /** The look-up of a finished task under way (`openFinishedTask`); a later one, or the person going on, ends it. */
  #finishedLookup = 0;
  /** The requests of that look-up: a later one, another view and `stop` abort them at once. */
  #finishedAbort: AbortController | null = null;

  /**
   * Show the finished task `id` read only (`FinishedDialog`). An engine with `task_finished` reads it by id from its
   * area's Backlog, in one question; without it, its entry is looked up in the finished tasks of its area, page by page
   * (at most `pages`, the newest first). Told when it is not there, and told apart when it is not among the pages read
   * (an area with more finished tasks than that).
   *
   * A second call (a second click) or another place the person went to meanwhile ends the look-up: nothing opens
   * over where the person is now, and a click opens the float at most once.
   */
  async openFinishedTask(id: string, pages = 20): Promise<void> {
    const area = id.split('/')[0];
    if (!area) return;
    const run = ++this.#finishedLookup;
    const view = this.view;
    const selected = this.selectedId;
    this.#finishedAbort?.abort();
    const abort = new AbortController();
    this.#finishedAbort = abort;
    const left = (): boolean => {
      const gone = this.stopped || run !== this.#finishedLookup || this.view !== view || this.selectedId !== selected;
      if (gone) abort.abort();
      return gone;
    };
    if (this.can('task_finished')) {
      let doc: TaskDocument;
      try {
        doc = await this.env.hub.finishedTask(id, abort.signal);
      } catch {
        if (!left()) this.say('error', 'peek.missing', { id });
        return;
      }
      if (left()) return;
      this.finishedPeek = finishedItemOf(doc);
      return;
    }
    const limit = 100;
    let offset = 0;
    for (let page = 0; page < pages; page += 1) {
      let doc: Finished;
      try {
        doc = await this.env.hub.finished({ area, limit, offset }, abort.signal);
      } catch {
        if (!left()) this.say('error', 'peek.missing', { id });
        return;
      }
      if (left()) return;
      const item = doc.items.find((it) => it.id === id);
      if (item) {
        this.finishedPeek = item;
        return;
      }
      if (doc.next_offset === undefined) {
        this.say('error', 'peek.missing', { id });
        return;
      }
      offset = doc.next_offset;
    }
    // More pages than were read: not found among them, which is not "gone".
    this.say('error', 'peek.notAmongNewest', { id, n: pages * limit });
  }
  get canMakeContacts(): boolean {
    return this.canContacts && !this.readOnly;
  }

  /** Open the form of a new contact. */
  openContactForm(opts: { area?: string } = {}): void {
    if (this.phase !== 'ready' || !this.canMakeContacts) return;
    this.contactDraft = { area: opts.area ?? this.meetingArea([]), name: '', org: '', role: '', emails: '', phones: '', tz: '', tags: '', notes: '' };
  }

  /** Open the form of an existing contact (the form the page made of it, `formOfContact`). */
  openContactDraft(form: ContactForm): void {
    if (this.phase !== 'ready' || !this.canMakeContacts) return;
    this.contactDraft = form;
  }

  closeContactForm(): void {
    this.contactDraft = null;
  }

  /** The engine reads a vCard or CSV text into contacts (`contacts_import`); a read-only hub makes none. */
  get canImportContacts(): boolean {
    return this.canMakeContacts && this.can('contacts_import');
  }
  /** The engine writes the contacts as a vCard or CSV text (`contacts_export`). */
  get canExportContacts(): boolean {
    return this.canContacts && this.can('contacts_export');
  }

  /** Open the dialog of the import or the export of contacts. */
  openContactsIo(kind: 'import' | 'export'): void {
    if (this.phase !== 'ready') return;
    if (kind === 'import' ? !this.canImportContacts : !this.canExportContacts) return;
    this.contactsIo = kind;
  }

  closeContactsIo(): void {
    this.contactsIo = null;
  }

  /** The area a new contact goes to first: the one of a new contact or meeting (the filter's, else the first). */
  get contactArea(): string {
    return this.meetingArea([]);
  }

  openContact(id: string): void {
    if (!this.canContacts) return;
    this.contactOpen = id;
  }

  closeContact(): void {
    this.contactOpen = null;
  }

  /**
   * The contacts a refused change is about, as they are now (read after the refusal, kept by id): the conflict center
   * shows them next to what was wanted. A contact that cannot be read is `null` (gone).
   */
  conflictContacts = $state<Record<string, ContactEntry | null>>({});

  private readContactsOf(refused: readonly Conflict[]): void {
    if (refused.some((c) => c.op.op === 'contact_set')) void import('./contactConflicts').then((m) => m.readContactsOf(this, refused));
  }

  /** The engine says who names a document: the reader shows it under the text. */
  get canNamedBy(): boolean {
    return this.capabilities?.includes('report_named_by') === true;
  }

  /** The engine lists the finished tasks that name a document too, when asked. */
  get canNamedByFinished(): boolean {
    return this.capabilities?.includes('report_named_by_finished') === true;
  }

  /** The documents and tasks that name the report or reference work `id` (`tasks.report_named_by`); `finished` also the
      finished tasks, which takes seconds. */
  readNamedBy(id: string, signal?: AbortSignal, finished?: boolean): Promise<ReportNamedByDocument> {
    return this.env.hub.reportNamedBy(id, signal, finished);
  }

  /** One contact with its text and its notes. */
  readContact(id: string, signal?: AbortSignal): Promise<ContactDocument> {
    return this.env.hub.contact(id, signal);
  }

  /** The reports or reference works of the vault, by area and newest first (`tasks.reports`). */
  readReports(kind: 'report' | 'reference', signal?: AbortSignal, search?: string): Promise<Reports> {
    return this.env.hub.reports(search ? { kind, search } : { kind }, signal);
  }

  /** One report or reference work with its text and the table of its references (`tasks.report`). */
  readReport(id: string, signal?: AbortSignal): Promise<ReportDocument> {
    return this.env.hub.report(id, signal);
  }

  /**
   * A file the report `id` names (`GET report_file`): its bytes and whether the text was cut after its first part;
   * `too_large` over its limit, null when the report does not name it or it cannot be read.
   */
  readReportFile(id: string, path: string, signal?: AbortSignal): Promise<ReportFileAnswer> {
    return this.env.hub.reportFile(id, path, signal);
  }

  /** The page can show the folder of a file in the file manager (the PC's hub; the web variant has no machine). */
  get canRevealReportFile(): boolean {
    return this.machineActions;
  }

  /** Show the folder of a file the report `id` names in the file manager. */
  revealReportFile(id: string, path: string): Promise<void> {
    return this.env.hub.revealReportFile(id, path);
  }

  /** One rule of the rules-vault the engine knows (`tasks.rule`). */
  readRule(id: string, signal?: AbortSignal): Promise<RuleDocument> {
    return this.env.hub.rule(id, signal);
  }

  /**
   * Ask the engine what the plan would be called (a dry run: nothing is written, nothing is scanned). The engine's
   * refusal is the answer when the form is not one, so the rules stay in one place.
   */
  async previewPlan(form: PlanForm, signal?: AbortSignal): Promise<PlanPreview> {
    if (form.title.trim() === '' || form.area === '' || this.readOnly) return { kind: 'unknown' };
    // A target task made with the plan: the same dry run asks the id it would get (a bare `new`: the plan and the task
    // name each other, and only the engine knows both ids; see `targetTaskOp`).
    const target = form.targetNew ? this.planTargetTitle(form) : '';
    if (form.targetNew && target === '') return { kind: 'unknown' };
    const ops = form.targetNew ? [planOp(form), targetTaskOp(form, target)] : [planOp(form)];
    try {
      const result = await this.env.hub.ops({ client_op_id: this.opId(), dry_run: true, ops }, signal);
      const entry = result.results[0];
      const made = result.results[1];
      // The plan first: a refused phase of the plan is what the person has to fix, and its chip shows it.
      if (entry && !entry.ok) return refusedPlan(entry.error);
      if (form.targetNew && !(made?.ok && typeof made.id === 'string')) {
        return { kind: 'refused', message: made?.error?.message ?? '' };
      }
      if (entry?.ok && typeof entry.id === 'string') {
        return {
          kind: 'ok',
          id: entry.id,
          renamed: entry.renamed === true,
          ...(form.targetNew && typeof made?.id === 'string' ? { target: made.id } : {}),
        };
      }
      return refusedPlan(entry?.error);
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        return { kind: 'refused', message: error.message };
      }
      return { kind: 'unknown' };
    }
  }

  /** The title of the target task the wizard makes: the one typed, else "Done: <plan title>". */
  planTargetTitle(form: PlanForm): string {
    const title = form.title.trim();
    return targetTitle(form, title === '' ? '' : translate(this.lang, 'plan.new.target_default', { title }));
  }

  /**
   * Make the plan, show it in the plan view and choose it there (or hand its id to the choice the wizard was opened
   * from, `openPlanWizard({ then })`). A target task to make goes in the same request,
   * after the plan (so it can be in it): the plan names it by the id the dry run `preview` gave it; when the engine
   * gave it another one meanwhile, the plan is pointed at that one.
   */
  async createPlan(form: PlanForm, preview?: PlanPreview | null): Promise<string | undefined> {
    const planned = preview?.kind === 'ok' ? preview : undefined;
    const making = form.targetNew && planned?.target !== undefined;
    const ops =
      making && planned
        ? [planOp(form, planned.target), targetTaskOp(form, this.planTargetTitle(form), planned.id)]
        : [planOp(form)];
    const result = await this.write(ops, { undoable: false });
    const first = result?.results[0];
    const id = first?.ok && first.outcome === 'created' ? first.id : undefined;
    if (!id) return undefined;
    if (making && planned) await this.settleTarget(form.kind, id, planned, result?.results[1]);
    const then = this.planningThen;
    this.planningThen = null;
    this.planning = false;
    if (then) then(id);
    else if (form.kind === 'project') this.openProject(id);
    else this.openPlan(id);
    return id;
  }

  /**
   * After a plan and its target task were made in one request, put right what moved between the dry run and the write
   * (another session made a file meanwhile): the engine renames a plan whose name is taken, so the task, made for the
   * id the dry run named, is moved to the plan that was made; a task the engine gave another id is named as the target;
   * a task the engine refused leaves the plan without a target instead of one that names no task.
   */
  private async settleTarget(
    kind: PlanKind,
    id: string,
    planned: { id: string; target?: string },
    made: Result['results'][number] | undefined,
  ): Promise<void> {
    if (!made?.ok || typeof made.id !== 'string') {
      await this.setPlanFile(kind, id, { target: null });
      return;
    }
    if (id !== planned.id) {
      const etag = typeof made.etag_after === 'string' ? made.etag_after : undefined;
      await this.write(
        [{ op: 'set', id: made.id, patch: kind === 'project' ? { project: id } : { plan: id }, ...(etag ? { if_match: etag } : {}) }],
        { undoable: false },
      );
    }
    if (made.id !== planned.target) await this.setPlanFile(kind, id, { target: made.id });
  }

  /**
   * Send operations and say what came of them. A part that failed is told per
   * operation; whatever the answer, the list is read again, so the page
   * never stands on a state it guessed.
   */
  /**
   * The last `write` reached no hub (none answered, the hub had no engine, or the page was not ready): nothing of it was
   * written, so it may be sent again as it is (the minutes keep such an entry as a draft). False after any answer, also a
   * refusal, and after an outcome that is not known.
   */
  lastWriteUnsent = false;

  /** The shortcuts of the minutes (concept 7.7), kept in this browser. */
  minutesShortcuts = $state<Shortcuts>(DEFAULT_SHORTCUTS);

  setMinutesShortcuts(shortcuts: Shortcuts): void {
    this.minutesShortcuts = shortcuts;
    safe(() => this.env.prefs.setItem(MINUTES_SHORTCUTS_KEY, JSON.stringify(shortcuts)));
  }

  /**
   * The vault of the hub the drafts of the minutes are kept for (`minutesDraftsKey`): named once the hub named its
   * vault; until then (and on a hub with one vault, and in the web variant) `null`. A page that shows drafts reads them
   * again when it changes.
   */
  minutesDraftsVault = $state<string | null>(null);

  /** The entries of the minutes of `id` that did not reach the hub yet, kept in this browser until they are written. */
  minutesDrafts(id: string): MinutesDraft[] {
    return draftsOf(safe(() => this.env.prefs.getItem(minutesDraftsKey(this.minutesDraftsVault))))[id] ?? [];
  }

  /** Keep the drafts of `id` for `vault` (the one they were read for; by default the one named now). */
  setMinutesDrafts(id: string, drafts: readonly MinutesDraft[], vault: string | null = this.minutesDraftsVault): void {
    const key = minutesDraftsKey(vault);
    const all = draftsOf(safe(() => this.env.prefs.getItem(key)));
    if (drafts.length === 0) delete all[id];
    else all[id] = [...drafts];
    safe(() => this.env.prefs.setItem(key, JSON.stringify(all)));
  }

  /** The hub named the vault it reads: the drafts are kept for it from now on, with what was kept before it was named. */
  private keepDraftsFor(vault: string): void {
    if (this.minutesDraftsVault === vault) return;
    safe(() => takeOverDrafts(this.env.prefs, vault));
    // Chapters typed before the hub named its vault are of the one it names now.
    for (const [key, draft] of [...this.chapterDrafts]) {
      const at = chapterDraftPlace(key);
      if (at.vault !== '') continue;
      this.chapterDrafts.delete(key);
      this.chapterDrafts.set(chapterDraftKey(vault, at.kind, at.owner, at.file), draft);
    }
    this.minutesDraftsVault = vault;
  }

  async write(
    ops: Op[],
    opts: {
      undoable?: boolean;
      tags?: TagEdit;
      /**
       * Told the answer as soon as it is there, before the list is read again (which takes as long as the engine
       * does, and a busy machine makes it long). It returns true when it has said what came of the write itself.
       */
      onAnswer?: (result: Result) => boolean;
      /** The words of a success that fit better than `write.saved` (the way back stays on the toast). */
      saidAs?: (result: Result) => Key | undefined;
      /** The values `saidAs` words need (`{title}` and the like). */
      saidWith?: Record<string, string | number>;
      /** A reorder: when it wrote more than one file, the words say that the order was renumbered there. */
      renumbers?: boolean;
      /**
       * The way back of a write the engine gives no inverse for (`unpromote`): it is put on the toast when the write
       * went through and the engine named none. The engine judges it like any other write.
       */
      undoWith?: Op[];
      /**
       * The way back of an earlier write this one completes (`undoOf` of its answer): put on the toast after this
       * write's own, so one Undo takes both back, the later first.
       */
      undoAfter?: Op[];
    } = {},
  ): Promise<Result | null> {
    // Every way to change a task ends here (keys, palette, menus, drops): refused with the reason, nothing is sent.
    if (this.readOnly) {
      if (this.phase === 'ready') this.#sayReadOnly();
      return null;
    }
    this.lastWriteUnsent = false;
    if (this.saving) return null;
    if (this.phase !== 'ready') {
      this.lastWriteUnsent = true;
      return null;
    }
    this.saving = true;
    this.answering = true;
    const { promise, resolve: settle } = Promise.withResolvers<void>();
    this.settling = promise;
    try {
      const result = await this.sendOps(asClaimant(ops, this.tasks, this.claimName));
      this.answering = false;
      const refused = conflictsOf(ops, result, Date.now(), opts.tags);
      this.conflictsState.add(refused);
      this.readContactsOf(refused);
      const failed = result.results.find((r) => !r.ok);
      if (opts.onAnswer?.(result)) {
        // said already
      } else if (failed) {
        const code = failed.error?.code ?? 'failed';
        // What went through before the failure can still be taken back.
        const undo = opts.undoable === false ? undefined : joinUndo(this.inverseOf(result), opts.undoAfter);
        if (code === 'conflict') this.say('error', 'write.conflict', {}, undo);
        else if (code === 'not_found') this.say('error', 'write.not_found', {}, undo);
        else if (code === 'exists') this.say('error', 'write.exists', {}, undo);
        else if (code === 'invalid_argument' || code === 'forbidden') {
          this.say('error', 'write.invalid', { message: failed.error?.message ?? code }, undo);
        } else this.say('error', 'write.failed', { code }, undo);
      } else {
        const undo = opts.undoable === false ? undefined : joinUndo(this.inverseOf(result) ?? opts.undoWith, opts.undoAfter);
        // A reorder numbers the neighbours where the spot needs it: more than one file is told.
        const files = result.results.reduce((n, r) => n + (r.writes ?? 0), 0);
        // A finish (`done`, a point of a path, a path) that started routines waiting for it says when they are due.
        const started = routinesStarted(result);
        const first = started[0];
        if (first) {
          const params = { id: first.id, due: first.due, n: started.length };
          this.say('ok', started.length > 1 ? 'routine.started_many' : 'routine.started', params, undo);
        } else {
          const said = opts.saidAs?.(result);
          if (said) {
            // The words of the write come first (where the card went: a status message, WCAG 4.1.3); a reorder that
            // renumbered its neighbours says that too, after them. Another write of several files keeps its own words.
            const where = translate(this.lang, said, opts.saidWith ?? {});
            const text = files > 1 && opts.renumbers ? `${where} ${translate(this.lang, 'write.renumbered', { n: files })}` : where;
            this.toast = { kind: 'ok', text, ...(undo ? { undo } : {}) };
          } else if (files > 1) this.say('ok', 'write.saved_many', { n: files }, undo);
          else this.say('ok', 'write.saved', {}, undo);
        }
      }
      await this.readAfter(ops);
      return result;
    } catch (error) {
      this.answering = false;
      if (error instanceof ApiError && error.code === 'outcome_unknown') {
        this.say('error', 'write.unknown');
      } else if (error instanceof ApiError && error.status === 409) {
        const refused = conflictsOfRequest(ops, Date.now(), opts.tags);
        this.conflictsState.add(refused);
        this.readContactsOf(refused);
        this.say('error', 'write.conflict');
      } else if (error instanceof ApiError && error.code === 'read_only') {
        this.#sayReadOnly();
      } else if (error instanceof ApiError && error.code === 'attach_no_folders') {
        // The hub reads no folder for the newest screenshot unless its settings name some.
        this.say('error', 'attach.no_folders');
      } else if (error instanceof ApiError && error.status === 400) {
        this.say('error', 'write.invalid', { message: error.message });
      } else {
        this.say('error', 'write.failed', {
          code: error instanceof ApiError ? error.code : 'offline',
        });
      }
      // No answer of the hub, or a hub without an engine: nothing of it was written (an unknown outcome is not this).
      this.lastWriteUnsent =
        !(error instanceof ApiError) || error.code === 'offline' || error.code === 'engine_unavailable' || error.status === 503;
      await this.readAfter(ops);
      return null;
    } finally {
      this.saving = false;
      this.answering = false;
      this.settling = null;
      this.writes += 1;
      // The marks were not judged while the write was on its way (see `keepMarksShown`): now they are, by the list the
      // write read after it.
      if (this.marks.length > 0) {
        this.marks = pruneMarks(this.marks, this.tasks, this.#arriving?.ids);
        this.keepMarksShown();
      }
      settle();
    }
  }

  /**
   * Send `ops`, one request after the other where they are more than the hub takes at once (`packetsOf`), and give one
   * answer for all, each entry at the position its operation has in `ops`. A request that fails after others went
   * through ends it there: what went through is written and has its way back, so the rest is answered as failed (the
   * tasks stay marked) rather than the whole as an error. Of a dry run nothing is written: its error is the caller's.
   * A request takes the versions the ones before it left (`carryVersions`).
   */
  private sendOps(ops: readonly Op[], dryRun = false): Promise<Result> {
    const packets = packetsOf(ops);
    // The usual write is one request: its own answer, handed on as it is.
    const only = packets.length === 1 ? packets[0] : undefined;
    return only === undefined ? this.sendPackets(ops, packets, dryRun) : this.sendPacket(only, dryRun);
  }

  private sendPacket(ops: Op[], dryRun: boolean): Promise<Result> {
    return this.env.hub.ops({ client_op_id: this.opId(), ...(dryRun ? { dry_run: true } : {}), ops });
  }

  private async sendPackets(ops: readonly Op[], packets: readonly Op[][], dryRun: boolean): Promise<Result> {
    let whole: Result | undefined;
    let offset = 0;
    for (const packet of packets) {
      const before: Result | undefined = whole;
      try {
        const answer = await this.sendPacket(carryVersions(packet, before?.results ?? []), dryRun);
        const results = offset === 0 ? answer.results : answer.results.map((r) => ({ ...r, n: r.n + offset }));
        whole = { ...answer, ok: answer.ok && (before?.ok ?? true), results: [...(before?.results ?? []), ...results] };
        offset += packet.length;
      } catch (error) {
        if (before === undefined || dryRun) throw error;
        const code = error instanceof ApiError ? (error.status === 409 ? 'conflict' : error.code) : 'offline';
        const message = error instanceof Error ? error.message : code;
        const failed = ops.slice(offset).map((op, i) => ({
          n: offset + i + 1,
          op: op.op,
          ok: false,
          outcome: 'failed',
          changed_ids: [],
          // Only the request that was refused says why; those after it were not sent.
          error: { code: i < packet.length ? code : 'offline', message, retryable: true },
        }));
        return { ...before, ok: false, results: [...before.results, ...failed] as Result['results'] };
      }
    }
    if (whole === undefined) throw new Error('nothing to send');
    return whole;
  }

  /** Read the saved views, noting the state of the views they were read at. */
  private readViews(): Promise<void> {
    const key = this.viewsKey;
    this.#viewsRev = key;
    return this.viewsState.load().then(() => {
      // A read that failed (a busy engine) is not a read: the next read of the list asks again.
      if (this.viewsState.failed && this.#viewsRev === key) this.#viewsRev = undefined;
    });
  }

  /**
   * The list after a write, and the views when the write was one of them (the snapshot does not hold the views). They are
   * read in any case: the snapshot read here may not show the write's `views_rev` yet (the hub reads the vault again on
   * the event of the write, which can come later); `viewsBehind` then does not read them a second time.
   */
  private async readAfter(ops: readonly Op[]): Promise<void> {
    await this.refresh();
    if (ops.some((op) => op.op === 'view_save' || op.op === 'view_delete')) await this.readViews();
  }

  /** The operations that take back what `result` did, for a write that completes it (`undoAfter`). */
  undoOf(result: Result): Op[] | undefined {
    return this.inverseOf(result);
  }

  /** The operations that take back what `result` did (only when every entry has one). */
  private inverseOf(result: Result): Op[] | undefined {
    const inverses: Op[] = [];
    for (const entry of result.results) {
      // An entry that failed changed nothing: it has no way back and needs none.
      if (!entry.ok || entry.outcome === 'unchanged') continue;
      // A routine it started (`repeat_after`) keeps its due date when the finish is taken back: no half way back.
      if ((entry.routines_started?.length ?? 0) > 0) return undefined;
      // A move that numbered neighbours: one set for each file written gives it its old `order` back (the inverse
      // alone would only restore the place).
      if (entry.restore && entry.restore.length > 0) {
        for (const step of entry.restore) {
          if (step.op !== 'set') return undefined;
          inverses.push({
            op: 'set',
            id: step.id,
            patch: (step.patch ?? {}) as Record<string, unknown>,
            ...(step.if_match ? { if_match: step.if_match } : {}),
          });
        }
        continue;
      }
      // Finishing is taken back by bringing the task back. What finishing set in motion beside the file (ticked steps,
      // closed plans) stays as it is, so with such effects no way back is offered rather than a half one.
      if (entry.op === 'done' && entry.id) {
        if (
          (entry.steps_ticked ?? 0) > 0 ||
          (entry.plans_closed?.length ?? 0) > 0 ||
          (entry.projects_closed?.length ?? 0) > 0
        ) {
          return undefined;
        }
        inverses.push({ op: 'reopen', id: entry.id });
        continue;
      }
      const inv = entry.inverse;
      if (!inv) return undefined;
      // An entry of a checklist changed: its old title, tick, tags and text, on the version the change left.
      if (inv.op === 'entry_set') {
        inverses.push({
          op: 'entry_set',
          id: inv.id,
          ...(typeof inv.title === 'string' ? { title: inv.title } : {}),
          ...(typeof inv.done === 'boolean' ? { done: inv.done } : {}),
          ...(typeof inv.done_on === 'string' ? { done_on: inv.done_on } : {}),
          ...(Array.isArray(inv.tags) ? { tags: inv.tags } : {}),
          ...(typeof inv.body === 'string' ? { body: inv.body } : {}),
          // a pin on top of the list taken back (capability `entry_favorite`)
          ...(typeof inv.favorite === 'boolean' ? { favorite: inv.favorite } : {}),
          // the entry it stood nested under, '' at the top (capability `entry_nest`)
          ...(typeof inv.parent === 'string' ? { parent: inv.parent } : {}),
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      // A point of a text made an entry: put back into the text at its place; an entry put back as a point: made an
      // entry again from that point (capability `entry_children`).
      if (inv.op === 'entry_to_item') {
        inverses.push({
          op: 'entry_to_item',
          id: inv.id,
          ...(typeof inv.at === 'number' ? { at: inv.at } : {}),
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      if (inv.op === 'entry_from_item') {
        if (typeof inv.item !== 'number') return undefined;
        inverses.push({ op: 'entry_from_item', id: inv.id, item: inv.item, ...(inv.if_match ? { if_match: inv.if_match } : {}) });
        continue;
      }
      // A deleted entry (one without attachments: the engine gives no inverse for one with) made again under its id,
      // with its title, tags, text, time, state, place and pin.
      if (inv.op === 'entry_add') {
        if (typeof inv.title !== 'string') return undefined;
        const fields = (inv.fields ?? {}) as Record<string, unknown>;
        inverses.push({
          op: 'entry_add',
          id: inv.id,
          title: inv.title,
          ...(Array.isArray(inv.tags) && inv.tags.length > 0 ? { tags: inv.tags } : {}),
          ...(typeof inv.body === 'string' && inv.body !== '' ? { body: inv.body } : {}),
          fields: {
            ...(typeof fields['created'] === 'string' ? { created: fields['created'] } : {}),
            ...(typeof fields['done'] === 'string' && fields['done'] !== '' ? { done: fields['done'] } : {}),
            ...(typeof fields['rank'] === 'number' ? { rank: fields['rank'] } : {}),
            ...(fields['favorite'] === true ? { favorite: true } : {}),
            ...(typeof fields['parent'] === 'string' ? { parent: fields['parent'] } : {}),
          },
        });
        continue;
      }
      // A moved entry back to where it stood in the list's own order, on the version the move left.
      if (inv.op === 'entry_move') {
        const ifMatch = inv.if_match ? { if_match: inv.if_match } : {};
        if (typeof inv.after === 'string') inverses.push({ op: 'entry_move', id: inv.id, after: inv.after, ...ifMatch });
        else if (typeof inv.before === 'string') inverses.push({ op: 'entry_move', id: inv.id, before: inv.before, ...ifMatch });
        else return undefined;
        continue;
      }
      // An entry moved into another list back into the one it came from, with the rank it had there.
      if (inv.op === 'entry_relist') {
        if (typeof inv.list !== 'string') return undefined;
        const rank = (inv.fields as { rank?: unknown } | undefined)?.rank;
        inverses.push({
          op: 'entry_relist',
          id: inv.id,
          list: inv.list,
          ...(typeof rank === 'number' ? { fields: { rank } } : {}),
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      // A checklist renamed: its old title; an empty one deleted: made again under its id with its day.
      if (inv.op === 'checklist_set') {
        if (typeof inv.title !== 'string') return undefined;
        inverses.push({ op: 'checklist_set', id: inv.id, title: inv.title, ...(inv.if_match ? { if_match: inv.if_match } : {}) });
        continue;
      }
      if (inv.op === 'checklist_new') {
        if (typeof inv.title !== 'string') return undefined;
        const created = (inv.fields as { created?: unknown } | undefined)?.created;
        inverses.push({
          op: 'checklist_new',
          id: inv.id,
          title: inv.title,
          ...(typeof created === 'string' ? { fields: { created } } : {}),
        });
        continue;
      }
      // Deliberately none for `entry_delete` and `checklist_delete`, the inverses of making an entry or a list: a new
      // task has no way back either, and the delete is one step away (and asks for an entry with attachments).
      if (inv.op === 'reorder') {
        inverses.push({
          op: 'reorder',
          id: inv.id,
          ...(inv.after ? { after: inv.after } : {}),
          ...(inv.before ? { before: inv.before } : {}),
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      // A meeting: its old frontmatter values back (`meeting_close` opens it again this way), a participant's old tick.
      if (inv.op === 'meeting_set') {
        inverses.push({
          op: 'meeting_set',
          id: inv.id,
          patch: (inv.patch ?? {}) as Record<string, unknown>,
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      if (inv.op === 'meeting_attend') {
        if (typeof inv.n !== 'number' && typeof inv.name !== 'string') return undefined;
        inverses.push({
          op: 'meeting_attend',
          id: inv.id,
          ...(typeof inv.n === 'number' ? { n: inv.n } : { name: inv.name as string }),
          present: inv.present === true,
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      // A contact: its old values back, a new one taken back by deleting it, a deleted one made again (the engine's).
      if (inv.op === 'contact_set' || inv.op === 'contact_delete' || inv.op === 'contact_new') {
        const { op, id, name, fields, body, patch, if_match: ifMatch } = inv;
        if (op === 'contact_new' && typeof name !== 'string') return undefined;
        inverses.push({ op, id, name, fields, body: body || undefined, patch, if_match: ifMatch } as Op);
        continue;
      }
      if (inv.op === 'tick_step') {
        if (typeof inv.n !== 'number') return undefined;
        inverses.push({
          op: 'tick_step',
          id: inv.id,
          n: inv.n,
          ...(typeof inv.done === 'boolean' ? { done: inv.done } : {}),
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      if (inv.op === 'answer') {
        if (typeof inv.question !== 'string') return undefined;
        inverses.push({
          op: 'answer',
          id: inv.id,
          question: inv.question,
          ...(typeof inv.option === 'number' ? { option: inv.option } : {}),
          ...(inv.clear === true ? { clear: true } : {}),
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      if (inv.op === 'move_area') {
        if (typeof inv.to_area !== 'string') return undefined;
        inverses.push({ op: 'move_area', id: inv.id, to_area: inv.to_area, ...(inv.if_match ? { if_match: inv.if_match } : {}) });
        continue;
      }
      if (inv.op === 'set_section') {
        if (typeof inv.heading !== 'string' || typeof inv.text !== 'string') return undefined;
        inverses.push({
          op: 'set_section',
          id: inv.id,
          heading: inv.heading,
          text: inv.text,
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      if (inv.op === 'set_body') {
        if (typeof inv.body !== 'string') return undefined;
        inverses.push({ op: 'set_body', id: inv.id, body: inv.body, ...(inv.if_match ? { if_match: inv.if_match } : {}) });
        continue;
      }
      // A calendar entry: the engine's inverse is the operation as it goes out (`time_set` with the old fields, `time_remove`
      // of one added, `time_add` of one removed, on the version the change left). A type or category of them likewise.
      if (/^time_(set|remove|add|(type|category)_(set|remove))$/.test(inv.op)) {
        inverses.push(inv as unknown as Op);
        continue;
      }
      // A view: made is taken back by deleting it, changed or deleted by saving the view as it was (the engine's).
      if (inv.op === 'view_delete') {
        // The engine deletes a view only on the version read: without it there is no way back to offer.
        if (!inv.if_match) return undefined;
        inverses.push({ op: 'view_delete', id: inv.id, if_match: inv.if_match });
        continue;
      }
      if (inv.op === 'view_save') {
        if (typeof inv.view !== 'object' || inv.view === null) return undefined;
        inverses.push({
          op: 'view_save',
          id: inv.id,
          view: inv.view as ViewForm,
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      // A learning point: the state and reason it had (or its note), on the version the change left.
      if (inv.op === 'node_set') {
        if (typeof inv.point !== 'string') return undefined;
        inverses.push({
          op: 'node_set',
          id: inv.id,
          point: inv.point,
          ...(inv.state !== undefined ? { state: inv.state } : {}),
          ...(typeof inv.reason === 'string' ? { reason: inv.reason } : {}),
          // The note is no field of `Inverse` before the engine writes notes (capability `node_note`).
          ...noteOf(inv),
          // XP written on a point: the XP it had, or none (capability `xp`)
          ...(typeof inv.xp === 'number' ? { xp: inv.xp } : {}),
          ...(inv.xp_clear === true ? { xp_clear: true as const } : {}),
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      // The chapters of a recording written: those there were, on the version the write left (capability `chapters`).
      if (inv.op === 'chapters_set') {
        if (typeof inv.asset !== 'string' || !inv.chapters) return undefined;
        inverses.push({
          op: 'chapters_set',
          id: inv.id,
          asset: inv.asset,
          chapters: { list: inv.chapters.list },
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      // A reward of a level granted (or not): the mark it had (capability `path_reward`).
      if (inv.op === 'path_reward') {
        if (typeof inv.level !== 'string' || typeof inv.given !== 'boolean') return undefined;
        inverses.push({ op: 'path_reward', id: inv.id, level: inv.level, given: inv.given, ...(inv.if_match ? { if_match: inv.if_match } : {}) });
        continue;
      }
      // The levels of a path written as a whole: the levels it had (capability `path_levels`).
      if (inv.op === 'path_levels') {
        if (typeof inv.levels !== 'object' || inv.levels === null || !Array.isArray(inv.levels.list)) return undefined;
        inverses.push({ op: 'path_levels', id: inv.id, levels: inv.levels, ...(inv.if_match ? { if_match: inv.if_match } : {}) });
        continue;
      }
      // Questions of a self check added or taken out: the other of the two (capability `path_questions`).
      if (inv.op === 'path_questions') {
        const key = Array.isArray(inv.add) ? 'add' : 'remove';
        const texts = inv[key];
        if (!Array.isArray(texts) || !texts.every((q) => typeof q === 'string')) return undefined;
        inverses.push({ op: 'path_questions', id: inv.id, [key]: texts, ...(inv.if_match ? { if_match: inv.if_match } : {}) });
        continue;
      }
      // XP of points and rewards of levels written at once: what stood there, `''` where nothing did (capability `path_xp`).
      if (inv.op === 'path_xp') {
        const points = Object.entries(inv.points ?? {});
        const rewards = Object.entries(inv.rewards ?? {});
        if (points.length + rewards.length === 0) return undefined;
        inverses.push({
          op: 'path_xp',
          id: inv.id,
          ...(points.length > 0 ? { points: Object.fromEntries(points) } : {}),
          ...(rewards.length > 0 ? { rewards: Object.fromEntries(rewards) } : {}),
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      // A point made a task: taken back while the task holds no work of its own (the engine judges that).
      if (inv.op === 'unpromote') {
        if (typeof inv.container !== 'string' || typeof inv.point !== 'string') return undefined;
        inverses.push({ op: 'unpromote', container: inv.container, point: inv.point, id: inv.id, ...(inv.if_match ? { if_match: inv.if_match } : {}) });
        continue;
      }
      // A plan, project, path or milestone file changed: its old values back, on the version the change left.
      if (inv.op === 'plan_set' || inv.op === 'project_set' || inv.op === 'path_set' || inv.op === 'milestone_set') {
        inverses.push({
          op: inv.op,
          id: inv.id,
          patch: (inv.patch ?? {}) as Record<string, unknown>,
          ...(inv.if_match ? { if_match: inv.if_match } : {}),
        });
        continue;
      }
      if (inv.op !== 'set') return undefined;
      inverses.push({
        op: 'set',
        id: inv.id,
        patch: (inv.patch ?? {}) as Record<string, unknown>,
        ...(inv.if_match ? { if_match: inv.if_match } : {}),
      });
    }
    return inverses.length > 0 ? inverses.reverse() : undefined;
  }

  async undo(): Promise<void> {
    const ops = this.toast?.undo;
    // While a write waits for its answer the toast is an older one: what it would undo may be touched by that write.
    if (!ops || this.answering) return;
    this.toast = null;
    // The list is read again inside the write and drops a selection that has no task any more: look before.
    const selectedBefore = this.selectedId;
    const peekingBefore = this.peeking;
    const soloBefore = this.solo;
    const fullBefore = this.full;
    // A click while the write under way still re-reads the list is queued, not lost.
    if (this.settling) await this.settling;
    const result = await this.write(ops, {
      undoable: false,
      onAnswer: (answer) => {
        if (answer.ok) {
          this.say('ok', 'write.undone');
          return true;
        }
        // A way back of several files (a move that numbered its neighbours) of which one changed meanwhile: the engine
        // took the others back, and the ones it could not are named.
        const failed = answer.results.filter((r) => !r.ok);
        const back = answer.results.filter((r) => r.ok && r.outcome !== 'unchanged').length;
        if (ops.length < 2 || back === 0 || failed.length === 0) return false;
        const ids = failed.map((r) => r.id ?? (ops[r.n - 1] as { id?: string } | undefined)?.id ?? '?').join(', ');
        this.say('error', 'write.undone_partly', { n: back, ids });
        return true;
      },
    });
    // A move taken back: the task has its old id again, the selection follows it.
    // Several moves taken back at once: the one of the selected task is found by its place in the batch.
    const back = result?.results.find((r) => {
      const op = ops[r.n - 1];
      return r.ok && r.outcome === 'moved' && typeof r.new_id === 'string' && op?.op === 'move_area' && op.id === selectedBefore;
    });
    if (back?.new_id && selectedBefore !== null) this.pins.renamed('task', selectedBefore, back.new_id);
    if (back?.new_id) {
      this.select(back.new_id);
      // And the float it was open in opens again on it (or the window of it alone shows it again).
      this.peeking = peekingBefore;
      this.solo = soloBefore;
      this.full = fullBefore;
    }
    // Not sent at all (the page is not ready any more): say so, the toast is gone.
    if (!result && !this.toast) this.say('error', 'write.failed', { code: 'offline' });
  }

  /** Take a reminder away (an open task or a finished one); `etag` is the version of the file that was shown. */
  async clearReminder(id: string, etag?: string): Promise<void> {
    await this.write([
      { op: 'set', id, patch: { remind: null }, ...(etag ? { if_match: etag } : {}) },
    ]);
  }

  /** Set one key of a task; `null` takes the key away. */
  async setField(id: string, key: string, value: FieldValue): Promise<void> {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) return;
    await this.write([
      { op: 'set', id, patch: { [key]: value }, ...(task.etag ? { if_match: task.etag } : {}) },
    ]);
  }

  /**
   * Tick or untick step `n` of the plan section of a task. `etag` is the version of the file the steps were read from:
   * if the file moved on, the engine refuses and the numbers are not applied to another text.
   */
  async tickStep(id: string, n: number, done: boolean, etag?: string): Promise<void> {
    await this.write([{ op: 'tick_step', id, n, done, ...(etag ? { if_match: etag } : {}) }]);
  }

  /**
   * The open detail of `id` is older than the list: the file changed (a write of this page, or outside) and the detail is
   * being read again. What it shows (which option is chosen, its version) is from before; a decision taken on it would
   * be sent on the old state.
   */
  detailBehind(id: string): boolean {
    const detail = this.detail;
    if (detail.state !== 'ok' || detail.id !== id) return false;
    const listed = this.tasks.find((t) => t.id === id)?.etag;
    return listed !== undefined && listed !== detail.doc.task.etag;
  }

  /**
   * Answer a question of the task: tick option `option` (1-based), or take the answer back with `null`. `etag` is the
   * version of the file the questions were read from; the engine refuses when it moved on.
   */
  async answerQuestion(id: string, key: string, option: number | null, etag?: string): Promise<void> {
    // Refused and said, not sent: the click chose by what the old detail showed (a second quick click on an answer).
    if (this.detailBehind(id)) {
      this.say('error', 'detail.busy_reading');
      return;
    }
    await this.write([
      {
        op: 'answer',
        id,
        question: key,
        ...(option === null ? { clear: true } : { option }),
        ...(etag ? { if_match: etag } : {}),
      },
    ]);
  }

  /** Add one dated line to the notes of a task; says whether it was written (the box is emptied only then). */
  async addNote(id: string, text: string, etag?: string): Promise<boolean> {
    const result = await this.write(
      [{ op: 'append_note', id, text, ...(etag ? { if_match: etag } : {}) }],
      { undoable: false },
    );
    return result?.ok === true;
  }

  /** Open steps at the end of the task's plan (the engine writes them, one line each). Says whether it wrote them. */
  async addSteps(id: string, steps: string[], etag?: string): Promise<boolean> {
    const result = await this.write([{ op: 'add_steps', id, steps, ...(etag ? { if_match: etag } : {}) }]);
    return result?.ok === true;
  }

  /**
   * Drop a task that will not be done: it is parked and the reason goes into its notes (the engine has no verb of its
   * own for it, and `done` would count it as finished). Two requests, one after the other: a batch does not stop at the
   * operation that failed, so a status that was refused (the file changed) would still get its note. The line is judged
   * before anything is written: the engine takes at most 1000 characters, and a status written without its note would be
   * half of it. Says whether both were written (the box is emptied only then). A routine (`repeat`) ends with it: no
   * further round comes, so it is only discarded with `endRoutine` (the person was asked); without, nothing is written.
   */
  async discard(id: string, reason: string, etag?: string, opts: { endRoutine?: boolean } = {}): Promise<boolean> {
    const text = reason.trim();
    if (text === '') return false;
    if (this.tasks.find((t) => t.id === id)?.repeat && opts.endRoutine !== true) return false;
    const line = translate(this.lang, 'discard.note', { reason: text });
    if ([...line].length > NOTE_MAX) {
      this.say('error', 'discard.too_long', { n: NOTE_MAX });
      return false;
    }
    const parked = await this.write([
      { op: 'set', id, patch: { status: 'parked' }, ...(etag ? { if_match: etag } : {}) },
    ]);
    if (parked?.ok !== true) return false;
    // The note goes in under the version the status left; a failure of it is told by `write` and the task stays parked.
    return this.addNote(id, line);
  }

  /**
   * Ask the engine what moving `id` to `toArea` would break (a dry run: nothing is written). The report is the
   * engine's: a taken slug is a conflict in it, what names the old id is in `references`.
   */
  async previewMove(
    id: string,
    toArea: string,
    signal?: AbortSignal,
  ): Promise<{ kind: 'ok'; move: MovePlan } | { kind: 'refused'; message: string } | { kind: 'unknown' }> {
    if (this.readOnly) return { kind: 'refused', message: this.readOnlyWhy.refused };
    try {
      const result = await this.env.hub.ops(
        { client_op_id: this.opId(), dry_run: true, ops: asClaimant([{ op: 'move_area', id, to_area: toArea }], this.tasks, this.claimName) },
        signal,
      );
      const entry = result.results[0];
      if (entry?.move) return { kind: 'ok', move: entry.move };
      return { kind: 'refused', message: entry?.error?.message ?? '' };
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        return { kind: 'refused', message: error.message };
      }
      return { kind: 'unknown' };
    }
  }

  /**
   * A task was dropped on an area: ask the engine what the move would do and show it. The same area is no move.
   * A later drop replaces an earlier one, and the answer of the earlier is not shown for it.
   */
  async askDropMove(id: string, toArea: string, among: readonly string[] = this.marks, fromView = false): Promise<void> {
    const task = this.tasks.find((x) => x.id === id);
    if (!task || task.area === toArea || !this.can('move_area') || this.saving) return;
    this.dropChoose = null;
    const seq = ++this.#dropAsks;
    // A marked task dropped with other marked ones takes them along: they are moved together, as in the list.
    const count = among.length > 1 && among.includes(id) ? among.length : 1;
    const etag = task.etag;
    const from = fromView ? { fromView } : {};
    this.dropMove = { id, toArea, count, ...(etag ? { etag } : {}), answer: null, checks: null, ...from };
    const still = (): boolean => seq === this.#dropAsks && this.dropMove?.id === id && this.dropMove.toArea === toArea;
    if (count > 1) {
      const checks = await this.previewBulkMove(toArea, among);
      if (!still()) return;
      // The engine could not be asked (the reason was told): nothing is left to confirm.
      this.dropMove = checks === null ? null : { id, toArea, count, answer: null, checks, ...from };
      return;
    }
    const answer = await this.previewMove(id, toArea);
    if (still()) this.dropMove = { id, toArea, count, ...(etag ? { etag } : {}), answer, checks: null, ...from };
  }

  cancelDropMove(): void {
    this.#dropAsks++;
    this.dropMove = null;
  }

  /** Let the person choose the area of `id` (the key `m` or the button of a row): the way without a drag. */
  chooseDropMove(id: string): void {
    if (this.refusedReadOnly() || !this.can('move_area') || this.saving || !this.tasks.some((x) => x.id === id)) return;
    this.dropChoose = id;
  }

  cancelDropChoose(): void {
    this.dropChoose = null;
  }

  /** The person confirmed the move the engine described. The version is the one that was shown. */
  async confirmDropMove(): Promise<void> {
    const asking = this.dropMove;
    if (asking && asking.count > 1) {
      const checks = asking.checks ?? [];
      if (!checks.some((c) => c.reasons.length === 0 && c.newId !== '')) return;
      this.#dropAsks++;
      this.dropMove = null;
      const moved = await this.bulkMove(asking.toArea, checks);
      // The card that was dragged in a view: where it went (when its own move was one that could be made).
      const own = checks.find((c) => c.id === asking.id && c.reasons.length === 0 && c.newId !== '');
      if (asking.fromView && moved > 0 && own) this.areaMoved = { id: own.newId, area: asking.toArea };
      return;
    }
    if (!asking || asking.answer?.kind !== 'ok' || asking.answer.move.conflicts.length > 0) return;
    // The version the person was shown, not the one the list has by now: a file that changed meanwhile is refused.
    this.#dropAsks++;
    this.dropMove = null;
    const newId = asking.answer.move.new_id;
    const done = await this.moveArea(asking.id, asking.toArea, asking.etag);
    // Only a move asked from a view is told to it: one from the overview or the dialog's choice is not that view's.
    if (done && asking.fromView) this.areaMoved = { id: newId, area: asking.toArea };
  }

  /** The task the last move confirmed in the dialog went to (its new id and area): a view announces it and follows it. */
  areaMoved = $state.raw<{ id: string; area: string } | null>(null);

  /**
   * Move `id` to `toArea`: the id changes, what named the old id names the new one, all or nothing (the engine).
   * `etag` is the version of the file that was shown. The selection follows the task. Taking it back is the inverse
   * the engine gave. Says whether it was written.
   */
  async moveArea(id: string, toArea: string, etag?: string): Promise<boolean> {
    const selectedBefore = this.selectedId;
    const peekingBefore = this.peeking;
    const soloBefore = this.solo;
    const fullBefore = this.full;
    const result = await this.write([
      { op: 'move_area', id, to_area: toArea, ...(etag ? { if_match: etag } : {}) },
    ]);
    const entry = result?.results[0];
    if (!entry?.ok || entry.outcome !== 'moved' || typeof entry.new_id !== 'string') return false;
    this.moveDraft(id, entry.new_id);
    this.pins.renamed('task', id, entry.new_id);
    if (selectedBefore === id) {
      this.select(entry.new_id);
      // The float the task was moved from shows it again under its new id (the read of the list closed it), and so
      // does a window of that task alone.
      this.peeking = peekingBefore;
      this.solo = soloBefore;
      this.full = fullBefore;
    }
    return true;
  }

  /**
   * Replace the text of a task by `text`. `etag` is the version of the file the text was read from: if the file moved
   * on, the engine refuses and the draft stays with the person. Says whether it was written (the editor closes only then).
   */
  async setBody(id: string, text: string, etag?: string): Promise<boolean> {
    const result = await this.write([{ op: 'set_body', id, body: text, ...(etag ? { if_match: etag } : {}) }]);
    return result?.ok === true;
  }

  /** Mark or unmark `id`; says whether it is marked now. */
  toggleMark(id: string): boolean {
    this.marks = toggleMark(this.marks, id);
    this.#markAnchor = id;
    this.#lastRange = null;
    return this.markSet.has(id);
  }

  /** The task marked last by a click or a key: where a Shift click starts its range. */
  #markAnchor: string | null = null;
  /** The range the last Shift click marked: a Shift click on one of its ends takes it back. */
  #lastRange: { ends: readonly [string, string]; ids: readonly string[] } | null = null;

  /**
   * The views whose tasks can be marked: the list, the board, the plan, the inbox and the saved views. One marking
   * for all of them: what is marked in one is marked in the next, as far as that view shows it.
   */
  get marking(): boolean {
    return this.view === 'list' || this.view === 'board' || this.view === 'plan' || this.view === 'inbox' || this.view === 'views';
  }

  /**
   * The tasks the view that is shown draws now, as the page reads them (App.svelte watches the main area: every
   * element of a task names it in `data-mark-id`): rows of a folded area, a folded column or stage, another plan, a
   * closed cell are not among them. `null` where nobody reads the page (the tests of the state): then all count.
   */
  drawn = $state.raw<ReadonlySet<string> | null>(null);

  /** Whether the view that is shown draws `id` now (see `drawn`). */
  draws(id: string): boolean {
    return this.drawn === null || this.drawn.has(id);
  }

  /**
   * The marked tasks the view that is shown draws: what Export, the context menu and the strip of the marks work on.
   * A mark of a task the view does not draw stays (one marking for all views), but nothing here changes or takes it.
   */
  get marksHere(): string[] {
    if (!this.marking) return [];
    return this.drawn === null ? this.marks : this.marks.filter((id) => this.drawn?.has(id));
  }

  /**
   * A click on a task with Shift marks instead of opening: from the task marked last (else the selected one) to this
   * one, along `order` (what the view shows, in its order); with neither, this task alone. A second such click on an
   * end of that range takes the range back. (Ctrl+click opens the task in a new tab, as a link does:
   * lib/taskApart.ts.) True when the click was a mark: the caller then opens nothing.
   */
  markClick(event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, id: string, order: readonly string[]): boolean {
    if (!event.shiftKey || event.ctrlKey || event.metaKey) return false;
    if (!this.marking || !this.draws(id)) return true;
    const last = this.#lastRange;
    if (last !== null && last.ends.includes(id) && this.markSet.has(id)) {
      this.setMarked(last.ids, false);
      return true;
    }
    const anchor = this.#markAnchor !== null && this.markSet.has(this.#markAnchor) ? this.#markAnchor : null;
    const from = [anchor, this.selectedId].find((x): x is string => x !== null && order.includes(x)) ?? id;
    const ids = rangeOf(order, from, id);
    this.marks = markAll(this.marks, ids);
    this.#markAnchor = id;
    this.#lastRange = { ends: [from, id], ids };
    return true;
  }

  /** Mark every task the list shows, along its rows. */
  markShown(): void {
    this.setMarked(this.listed.map((t) => t.id), true);
  }

  /** Mark `ids` or take their marks off (the box of a group, all that is shown); the other marks stay. */
  setMarked(ids: readonly string[], on: boolean): void {
    this.marks = on ? markAll(this.marks, ids) : unmarkAll(this.marks, ids);
    this.#lastRange = null;
  }

  /**
   * The marks while a range grows and shrinks under the pointer or the arrow keys (lib/markMany.ts): `ids` marked or
   * not, on top of the marks `base` from before it. `end` is where a Shift click after it starts.
   */
  spanMarks(base: readonly string[], ids: readonly string[], on: boolean, end: string): void {
    this.marks = on ? markAll(base, ids) : unmarkAll(base, ids);
    this.#markAnchor = end;
    this.#lastRange = null;
  }

  /**
   * The tables of a view that draws figures and no tasks (the learning statistics): what the export and the print of
   * the menu View take while it is shown. The view sets them once it is there and takes them back when it goes.
   */
  viewTables = $state.raw<ViewTables | null>(null);
  /** The controls of the view shown for the popover "View options" beside the tabs (views/ViewOptions.svelte). */
  viewOptions = $state.raw<Snippet | null>(null);

  /** The question before an export takes something of areas that are not released (views/ExportAskDialog.svelte). */
  exportAsk = $state.raw<ExportAsk | null>(null);

  /**
   * Go on with an export of `areas`: at once when every one is released, else after the person said what may leave. The
   * answer holds for this one export and the areas it named; closing the question exports nothing. Before the classes are
   * read nothing can be asked, and `go` holds everything back. `whole`: the export cannot leave a part out (the print of a
   * card is the card as it stands).
   */
  askLeaving(areas: Iterable<string>, go: (released: ReadonlySet<string>) => unknown, whole = false): unknown {
    const all = [...new Set(areas)];
    const held = all.filter((area) => !this.mayRememberArea(area)).toSorted();
    if (held.length === 0 || this.hubAreas.length === 0) return go(NO_AREAS);
    this.exportAsk = {
      areas: held.map((name) => ({ name, isPrivate: this.hubAreas.find((a) => a.name === name)?.data_class === 'private' })),
      some: !whole && held.length < all.length,
      noClasses: this.hubAreas.every((a) => a.data_class === 'unclassified'),
      go,
    };
    return undefined;
  }

  /** The question, taken off the page: answered (then its `go` is called) or given up. */
  takeExportAsk(): ExportAsk | null {
    const ask = this.exportAsk;
    this.exportAsk = null;
    return ask;
  }

  /** The tables of the view shown, when it gave some (also for the words of the export entries, lib/exportWord.ts). */
  get ownTables(): ViewTables | null {
    return this.viewTables !== null && this.viewTables.view === this.view ? this.viewTables : null;
  }

  /**
   * Whether the view that is shown draws tasks an export can take (the list, the board, the plan, an open saved view),
   * or gave its tables of figures.
   */
  get exportable(): boolean {
    // a task that fills the page is no list
    if (this.full) return false;
    return this.view === 'list' || this.view === 'board' || this.view === 'plan' || (this.view === 'views' && this.viewsState.open !== null) || this.ownTables !== null;
  }

  /** A choice of a view kept in this browser (`tasks-desktop.view.<name>`): the periods of the learning views. */
  viewPref(name: string): string | null {
    return safe(() => this.env.prefs.getItem(`tasks-desktop.view.${name}`));
  }

  setViewPref(name: string, value: string): void {
    safe(() => this.env.prefs.setItem(`tasks-desktop.view.${name}`, value));
  }

  /** Save or copy the tables of the view shown (lib/viewTablesOut.ts, loaded then). */
  private async exportTables(own: ViewTables, format: ExportFormat, how: 'save' | 'copy', as: CopyFormat, released: ReadonlySet<string>): Promise<void> {
    const out = await import('./viewTablesOut');
    const tables = own.tables(released);
    const n = out.rowCount(tables);
    if (n === 0) return this.sayTables(own, 'error', 'empty');
    const text = out.tablesText(own, tables, format, this.localDay(), this.csvSeparator);
    const { ok, textOnly } =
      how === 'save' ? { ok: this.env.out.save(exportFileName(own.view, this.localDay(), format), text, EXPORT_FILES[format].type), textOnly: false } : await this.copyExport(text, format, as);
    if (!ok) this.sayTables(own, 'error', how === 'save' ? 'save_failed' : 'copy_failed');
    else if (textOnly) this.tell('ok', 'copyas.text_only');
    else this.sayTables(own, 'ok', how === 'save' ? 'saved' : 'copied', n);
  }

  private sayTables(own: ViewTables, kind: Toast['kind'], what: Parameters<ViewTables['words']>[0], n = 0): void {
    this.toast = { kind, text: own.words(what, n) };
  }

  /** The tables of the view shown as a sheet, for the printer (`print`) or a picture. */
  private async tablesSheet(own: ViewTables, released: ReadonlySet<string>): Promise<{ sheet: PrintSheet; count: number } | null> {
    const out = await import('./viewTablesOut');
    const tables = own.tables(released);
    const count = out.rowCount(tables);
    if (count === 0) {
      this.sayTables(own, 'error', 'empty');
      return null;
    }
    return { sheet: out.tablesSheet(own, tables, this.localDay()), count };
  }

  /**
   * The name of a plan or a saved view in the name of the file: its slug, when its area may leave the app; a plan or
   * a view kept in a private area may select tasks of public ones, and its id must not go with them.
   */
  private exportName(kind: 'plan' | 'view', id: string, released: ReadonlySet<string>): string {
    const slug = id.slice(id.indexOf('/') + 1);
    return slug !== '' && this.areaMayLeave(areaOfId(id), released) ? `${kind}-${slug}` : kind;
  }

  /**
   * What the view that is shown draws, as rows for an export: the board's columns, the plan's stages, the groups or
   * cells of a saved view (nothing where it draws only a note), the list's rows for the list. `view` names it for the
   * file; a view that draws no tasks has none.
   */
  viewRows(released: ReadonlySet<string> = NO_AREAS): { view: string; rows: ExportRow[]; data: GroupWords; words: GroupWords } {
    const t = (key: Key, params: Record<string, string | number> = {}) => translate(this.lang, key, params);
    const plain = { data: AS_THEY_ARE, words: AS_THEY_ARE };
    switch (this.view) {
      case 'list':
        return { view: 'list', rows: this.listed.map((task) => ({ task })), ...plain };
      case 'board': {
        // A file keeps the status word of the engine; the page for the printer says it as the board does.
        const status = (v: string) => labelOf(this.lang, 'status', v);
        return { view: 'board', rows: boardRows(this.shown), data: AS_THEY_ARE, words: { group: status, row: status } };
      }
      case 'plan': {
        const plan = chosenPlan(this.snapshot?.plans ?? [], this.planChoice);
        const name = (stage: number | null) => (stage === null ? t('plan.no_stage') : t('plan.stage', { n: stage }));
        return { view: plan === '' ? 'plan' : this.exportName('plan', plan, released), rows: stageRows(stagesOf(this.shown, plan === '' ? null : plan), name), ...plain };
      }
      case 'views': {
        const open = this.viewsState.open;
        if (open === null) break;
        const view = this.exportName('view', open.id, released);
        const fields = this.viewsState.groupingsShown?.fields ?? [];
        const columns = fields.find((f) => f.field === open.group_by);
        const rows = open.group_by2 === undefined ? undefined : fields.find((f) => f.field === open.group_by2);
        // As the view: a field it does not know, or a matrix without its second field, is a note and no tasks.
        if (!columns || (open.display === 'matrix' && !rows)) return { view, rows: [], ...plain };
        // The group of no value is named; a group by plan, by the plans a task plays into or by project does not name
        // one kept in an area that may not leave (its id names the area).
        const named = (field: string) => (value: string) => {
          if (value === NONE) return t('views.none');
          if ((field === 'plan' || field === 'touches' || field === 'project') && !this.areaMayLeave(areaOfId(value), released)) {
            return t(field === 'project' ? 'export.private_project' : 'export.private_plan');
          }
          return value;
        };
        // For the printer, the page's words as the view shows them (the status, the who, P1).
        const shown = (field: string) => (value: string) => {
          const name = named(field)(value);
          if (name !== value) return name;
          if (field === 'status' || field === 'actor' || field === 'state' || field === 'cross') return labelOf(this.lang, field, value);
          if (field === 'prio') return `P${value}`;
          return groupTitle(field, value, { plans: this.snapshot?.plans, projects: this.projects }) ?? value;
        };
        const second = rows?.field ?? columns.field;
        const tasks = this.tasksOfView(open);
        return {
          view,
          rows:
            open.display === 'matrix' && rows
              ? cellRows(cellsOf(tasks, rows, columns, this.derivedValues), (v) => v)
              : groupRows(groupsOf(tasks, columns, this.derivedValues), (v) => v),
          data: { group: named(columns.field), row: named(second) },
          words: { group: shown(columns.field), row: shown(second) },
        };
      }
    }
    return { view: 'list', rows: [], ...plain };
  }

  /**
   * The rows an export takes: the view's (in the list only the marked ones when some are marked: the other views do
   * not show the marks), none of a private or unclassified area (`kept`: how many tasks stay in the app for that), and
   * no id of a plan kept in such an area. `released` are the areas the person let go for this export all the same.
   * `rows` name their groups for a file, `printRows` in the page's words.
   */
  exportRows(released: ReadonlySet<string> = NO_AREAS): { view: string; rows: ExportRow[]; printRows: ExportRow[]; kept: number } {
    const { view, rows, data, words } = this.viewRows(released);
    // The marks of the tasks the view draws: a mark of another view's task neither narrows nor empties this export.
    const marked = onlyMarked(rows, new Set(this.marksHere));
    const { rows: out, kept } = mayLeave(marked, (task) => this.areaMayLeave(task.area, released));
    const leaving = withoutPlansOf(out, (plan) => this.areaMayLeave(areaOfId(plan), released));
    return { view, rows: relabel(leaving, data), printRows: relabel(leaving, words), kept };
  }

  /** The areas of the tasks an export of the view would take: what `askLeaving` looks at. */
  private exportAreas(): Set<string> {
    return new Set(onlyMarked(this.viewRows().rows, new Set(this.marksHere)).map((r) => r.task.area));
  }

  /** The text of an export in `format`, with the name of its view and how many tasks it holds and keeps back. */
  exportTasks(format: ExportFormat, released: ReadonlySet<string> = NO_AREAS): { view: string; text: string; count: number; kept: number } {
    const { view, rows, kept } = this.exportRows(released);
    // The spreadsheet that opens the file is the one of the system: its locale decides the column separator.
    const separator = csvSeparatorFor(this.env.preferredLanguages[0]);
    return { view, text: rowsText(rows, format, separator, view), count: taskCount(rows), kept };
  }

  /**
   * Export what the view shows: as a file the browser saves (named by the view and the day) or onto the clipboard. An
   * export of nothing is not made and says so; areas that are not released are asked about first (`askLeaving`), and the
   * tasks that stay in the app then are named by their number.
   */
  async exportView(format: ExportFormat, how: 'save' | 'copy', as: CopyFormat = 'raw'): Promise<void> {
    const own = this.ownTables;
    if (own) {
      await this.askLeaving(own.areas?.() ?? [], (released) =>
        this.exportTables(own, format, how, as, released).catch(() => this.sayTables(own, 'error', how === 'save' ? 'save_failed' : 'copy_failed')),
      );
      return;
    }
    await this.askLeaving(this.exportAreas(), (released) => this.exportReleased(format, how, as, released));
  }

  private async exportReleased(format: ExportFormat, how: 'save' | 'copy', as: CopyFormat, released: ReadonlySet<string>): Promise<void> {
    const { view, text, count, kept } = this.exportTasks(format, released);
    if (count === 0) {
      this.sayNothingExported(kept);
      return;
    }
    const file = EXPORT_FILES[format];
    const { ok, textOnly } =
      how === 'save' ? { ok: this.env.out.save(exportFileName(view, this.localDay(), format), text, file.type), textOnly: false } : await this.copyExport(text, format, as);
    const done = how === 'save' ? 'saved' : textOnly ? 'copied_text' : 'copied';
    if (!ok) this.say('error', how === 'save' ? 'export.failed' : 'export.copy_failed', { n: count });
    else if (kept > 0) this.say('ok', `export.${done}_kept`, { n: count, m: kept });
    else this.say('ok', `export.${done}`, { n: count });
  }

  /** The open tasks a selection names (an area, a plan, a group of a view: a tile of the context menu). */
  tasksOfSelect(select: Partial<ViewSelect>): TaskEntry[] {
    return applyFilter(
      this.tasks,
      this.matchFilter(filterOfSelect({ ...emptySelect(), ...select })),
      this.today,
      this.crossIndex,
      this.quickWinSet,
      this.projectOf,
    );
  }

  /**
   * Copy `tasks` onto the clipboard in `format`: a task of the context menu, the marked ones it was opened on, or the
   * tasks of a tile. The rules of the button Export hold: none of a private or unclassified area without asking, no id of
   * a plan kept in one, an export of nothing is not made and says so.
   */
  async copyTasks(tasks: readonly TaskEntry[], format: ExportFormat, as: CopyFormat = 'raw'): Promise<void> {
    await this.askLeaving(tasks.map((task) => task.area), (released) => this.copyReleased(tasks, format, as, released));
  }

  private async copyReleased(tasks: readonly TaskEntry[], format: ExportFormat, as: CopyFormat, released: ReadonlySet<string>): Promise<void> {
    const { rows: out, kept } = mayLeave(
      tasks.map((task) => ({ task })),
      (task) => this.areaMayLeave(task.area, released),
    );
    const rows = withoutPlansOf(out, (plan) => this.areaMayLeave(areaOfId(plan), released));
    const count = taskCount(rows);
    if (count === 0) {
      this.sayNothingExported(kept);
      return;
    }
    const text = rowsText(rows, format, csvSeparatorFor(this.env.preferredLanguages[0]), 'tasks');
    const { ok, textOnly } = await this.copyExport(text, format, as);
    // Only the text went (a browser without rich text): said, and the tasks held back still are.
    const done = textOnly ? 'copied_text' : 'copied';
    if (!ok) this.say('error', 'export.copy_failed', { n: count });
    else if (kept > 0) this.say('ok', `export.${done}_kept`, { n: count, m: kept });
    else this.say('ok', `export.${done}`, { n: count });
  }

  /** Why an export (or a print) made nothing: the view shows no task, or every task shown is held back. */
  private sayNothingExported(kept: number): void {
    // Before the classes are read (or when the hub could not tell them) every task is held back: that is not their class.
    const key = kept === 0 ? 'export.empty' : this.hubAreas.length === 0 ? 'export.classes_unknown' : 'export.only_kept';
    this.say('error', key, { m: kept });
  }

  /**
   * Print what the view shows, or save it as a PDF from the print dialog: the same rows as an export (the view's order
   * and groups, nothing of a private or unclassified area), as a page of its own with the view, the day, the count and
   * the filters on top. The list's filters are named only where they make the view (not in a saved view, which has its
   * own selection), and a chip that names an area which may not leave is not.
   */
  printView(): void {
    const own = this.ownTables;
    if (own) {
      this.askLeaving(own.areas?.() ?? [], (released) => {
        void this.tablesSheet(own, released)
          .then((made) => {
            if (made && !this.env.out.print(made.sheet)) this.say('error', 'print.failed');
          })
          .catch(() => this.say('error', 'print.failed'));
      });
      return;
    }
    this.askLeaving(this.exportAreas(), (released) => {
      const sheet = this.viewSheet(released);
      if (sheet && !this.env.out.print(sheet.sheet)) this.say('error', 'print.failed');
    });
  }

  /** Whether this page can make a picture of a view. */
  get canPng(): boolean {
    return this.env.out.png !== undefined;
  }

  /** The sheet of `printView` as one long picture. */
  async pngView(): Promise<void> {
    const own = this.ownTables;
    await this.askLeaving(own ? (own.areas?.() ?? []) : this.exportAreas(), (released) => this.pngReleased(own, released));
  }

  private async pngReleased(own: ViewTables | null, released: ReadonlySet<string>): Promise<void> {
    const made = own ? await this.tablesSheet(own, released).catch(() => null) : this.viewSheet(released);
    if (!made || !this.env.out.png) return;
    const result = await this.env.out.png(made.sheet, exportFileName(this.view, this.localDay(), 'markdown').replace(/\.[a-z]+$/, '.png'));
    if (result === 'saved' && own) this.sayTables(own, 'ok', 'png_saved', made.count);
    else if (result === 'saved') this.say('ok', 'export.png_saved', { n: made.count });
    else this.say('error', result === 'too_long' ? 'export.png_too_long' : 'export.png_failed', { n: made.count });
  }

  /** What the view shows for the way out of the page, as a sheet; null when that is nothing (it says so). */
  private viewSheet(released: ReadonlySet<string>): { sheet: PrintSheet; count: number } | null {
    const { printRows: rows, kept } = this.exportRows(released);
    const leaves = (area: string | undefined): boolean => this.areaMayLeave(area, released);
    const count = taskCount(rows);
    if (count === 0) {
      this.sayNothingExported(kept);
      return null;
    }
    const t = (key: Key, params: Record<string, string | number> = {}) => translate(this.lang, key, params);
    const open = this.viewsState.open;
    const name =
      this.view === 'views'
        ? open !== null && leaves(areaOfId(open.id)) ? open.title : t('nav.views')
        : t(`nav.${this.view}` as Key);
    // A chip that names an area, or a plan kept in an area, which may not leave is not printed.
    const filters =
      this.view === 'views'
        ? []
        : activeFilters(this.filter)
            .filter((item) => (item.kind === 'area' ? leaves(item.value) : item.kind === 'plan' || item.kind === 'touches' ? leaves(areaOfId(item.value)) : true))
            .map((item) => chipLabel(this.lang, this.filter, item, { short: this.shortAreas, all: this.allAreaNames, further: this.furtherCount }));
    // The words of the search may name what is held back (an id, a word of a title): they are printed only when no task
    // of an area that may not leave has them; else the page says that a search narrows the list, not what it is.
    const words = this.view === 'views' ? '' : this.filter.query.trim();
    const query = words === '' ? '' : this.namesHeldBack(words, released) ? t('print.search_held') : `"${words}"`;
    const facts = [
      `${name} · ${this.localDay()} · ${t('print.count', { n: count })}`,
      ...(filters.length > 0 || query !== '' ? [t('print.filters', { what: [...(query ? [query] : []), ...filters].join(', ') })] : []),
      ...(kept > 0 ? [t('print.kept', { m: kept })] : []),
    ];
    const headers = [t('print.col.id'), t('print.col.title'), t('list.filter.status'), t('filter.field.prio'), t('filter.field.effort'), t('list.filter.actor')];
    const cells = (task: TaskEntry) => [
      task.id,
      task.title,
      labelOf(this.lang, 'status', task.status),
      task.prio === undefined ? '' : String(task.prio),
      task.effort ?? '',
      task.actor === undefined ? '' : labelOf(this.lang, 'actor', task.actor),
    ];
    return { sheet: sheetOf(rows, t('app.title'), facts, headers, cells), count };
  }

  /** Whether `words` are found in the id or the title of a task of an area that may not leave (or name such an area). */
  private namesHeldBack(words: string, released: ReadonlySet<string>): boolean {
    const w = words.toLowerCase();
    return this.tasks.some((task) => !this.areaMayLeave(task.area, released) && (task.id.toLowerCase().includes(w) || task.title.toLowerCase().includes(w)));
  }

  /** The day of the clock in the person's time zone, as `YYYY-MM-DD`. */
  private localDay(): string {
    const d = new Date(this.env.now());
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /** Take the marks off `ids`: their rows are no longer seen (an area of the list folded away). */
  unmark(ids: readonly string[]): void {
    if (this.marks.length === 0 || ids.length === 0) return;
    const gone = new Set(ids);
    const kept = this.marks.filter((id) => !gone.has(id));
    if (kept.length !== this.marks.length) this.marks = kept;
  }

  /** Only the tasks the list shows stay marked: a mark that cannot be seen must not be changed. */
  keepMarksShown(): void {
    // Not while a write is on its way: a list read in the middle of it may lack tasks the write has moved already, and
    // their marks would go before the answer can tell where the tasks went. The read after the write sets this right.
    if (this.marks.length === 0 || this.saving) return;
    const shown = new Set(this.shown.map((t) => t.id));
    const arriving = this.#arriving?.ids;
    const kept = this.marks.filter((id) => shown.has(id) || arriving?.has(id));
    if (kept.length === this.marks.length) return;
    // Marks made in a saved view (whose selection is its own) can be of tasks the filter of the list hides: they go
    // here, and the person is told, so a mark is never lost without a word.
    const hidden = this.marks.filter((id) => !kept.includes(id) && this.tasks.some((t) => t.id === id)).length;
    this.marks = kept;
    if (hidden > 0) this.say('ok', 'marks.hidden', { n: hidden });
  }

  /**
   * The new ids a batch of moves gave its marks, and how many reads of the list had begun when it was answered. A
   * read that began before the answer may bring the list of before (an event of the hub had started it), which does
   * not know the new ids yet: they are not taken off the marks for it. A read that began after the answer clears this
   * once its list knows the new ids; a list that still lacks them (the hub answered from the state before the move) is
   * not believed at once, but only for `LATE_READS` reads, so a mark of a task that is really gone does not stay.
   */
  #arriving: { ids: ReadonlySet<string>; before: number; late: number } | null = null;
  /** The reads of the list begun so far (see `#arriving`). */
  #reads = 0;

  clearMarks(): void {
    this.marks = [];
    this.#markAnchor = null;
    this.#lastRange = null;
  }

  /** Say something to the person without writing (a refusal before anything is sent). */
  tell(kind: Toast['kind'], key: Key, params: Record<string, string | number> = {}): void {
    this.say(kind, key, params);
  }

  /**
   * The keys of `patch` on every marked task, as ONE request up to `BULK_MAX` of them (more: one request after the
   * other, `sendOps`): the engine takes a batch as a whole (one write of the index), each task with the version that
   * was shown. A task that changed meanwhile fails alone and is told; the rest is kept. The marks stay on the tasks that failed, so a second try is one click; a mark made while the request was
   * under way is not touched.
   */
  async bulkSet(patch: Record<string, unknown>, tags?: TagEdit): Promise<void> {
    const ops = bulkSetOps(this.tasks, this.marks, patch, tags);
    if (ops.length === 0) {
      this.say('ok', 'bulk.nothing');
      return;
    }
    await this.write(ops, { ...(tags ? { tags } : {}), onAnswer: this.batchAnswer(ops) });
  }

  /** The choice of tags that is open (`TagDialog.svelte`): for which tasks, and whether tags are added or taken away. */
  tagging = $state.raw<{ ids: readonly string[]; mode: 'add' | 'remove' } | null>(null);

  /**
   * Open the choice of tags for the task `id`, or for all the marked tasks when it is one of them (as the context menu
   * of a marked row works on the selection); `alone`: for that task whatever is marked (the "+" of its detail).
   */
  openTagging(id: string, mode: 'add' | 'remove', alone = false): void {
    if (this.refusedReadOnly() || !this.can('ops') || this.phase !== 'ready') return;
    const ids = tagTargets(id, this.marks, this.tasks, alone);
    if (ids.length > 0) this.tagging = { ids, mode };
  }

  closeTagging(): void {
    this.tagging = null;
  }

  /**
   * Add tags to the tasks `ids` and take others away: one batch of `set`, each task with the version that was shown
   * (`if_match`) and its own list of tags worked out from what it has; a task that has what was asked for already is
   * left out. One message with the way back. What the engine refuses (a tag it does not take, a task that changed
   * meanwhile) fails alone and is handed back with the engine's words. Null: nothing was sent or no answer came.
   */
  async editTags(
    ids: readonly string[],
    edit: TagEdit,
  ): Promise<{ changed: number; failed: { id: string; message: string }[] } | null> {
    const ops = bulkSetOps(this.tasks, ids, {}, edit);
    if (ops.length === 0) {
      this.say('ok', 'bulk.nothing');
      return { changed: 0, failed: [] };
    }
    let failed: { id: string; message: string }[] = [];
    const onAnswer = (result: Result): boolean => {
      failed = [];
      for (const r of result.results) {
        if (r.ok) continue;
        const id = ops[r.n - 1]?.id ?? (r.error?.details as { id?: unknown } | undefined)?.id;
        failed.push({ id: typeof id === 'string' ? id : '?', message: r.error?.message ?? r.error?.code ?? 'failed' });
      }
      const undo = this.inverseOf(result);
      if (failed.length === 0) this.say('ok', 'bulk.saved', { n: ops.length }, undo);
      else this.say('error', 'tags.partial', { done: ops.length - failed.length, failed: failed.length }, undo);
      return true;
    };
    const result = await this.write(ops, { tags: edit, onAnswer });
    if (!result) return null;
    return { changed: ops.length - failed.length, failed };
  }

  /** Every open task that carries `tag`, in the list, without other filters (a click on a tag). */
  showTag(tag: string): void {
    this.closeTagging();
    this.peeking = false;
    this.filter = { ...freshFilter(), fields: { tag: [tag] } };
    // The text search belongs to the words that are gone.
    this.scheduleTextSearch('', 0);
    this.setView('list');
  }

  /**
   * Put the chosen tasks into a plan (and phase) or a project: one batch of `set`, each task with the version that was
   * shown (`if_match`), one message with the way back. What the engine refuses (an area the plan does not cover, a task
   * that changed meanwhile) fails alone and is handed back with the engine's words, task by task; the rest stays
   * written. Null: nothing was sent (read only, a write under way) or the answer did not come.
   */
  async addTasksTo(
    ids: readonly string[],
    target: AddTarget,
  ): Promise<{ added: number; failed: { id: string; message: string }[] } | null> {
    const ops = addOps(this.tasks, ids, target);
    if (ops.length === 0) {
      this.say('ok', 'bulk.nothing');
      return { added: 0, failed: [] };
    }
    let failed: { id: string; message: string }[] = [];
    const onAnswer = (result: Result): boolean => {
      failed = [];
      for (const r of result.results) {
        if (r.ok) continue;
        const id = ops[r.n - 1]?.id ?? (r.error?.details as { id?: unknown } | undefined)?.id;
        failed.push({ id: typeof id === 'string' ? id : '?', message: r.error?.message ?? r.error?.code ?? 'failed' });
      }
      const undo = this.inverseOf(result);
      if (failed.length === 0) this.say('ok', 'pick.added', { n: ops.length }, undo);
      else this.say('error', 'pick.partial', { done: ops.length - failed.length, failed: failed.length }, undo);
      return true;
    };
    const result = await this.write(ops, { onAnswer });
    if (!result) return null;
    return { added: ops.length - failed.length, failed };
  }

  /**
   * What a batch of `set` on marked tasks says when its answer is there: how many went through, how many failed (each
   * failed one stays marked, the others are taken off), with the way back of those that went through.
   */
  private batchAnswer(ops: readonly { id: string }[]): (result: Result) => boolean {
    const sent = new Set(ops.map((o) => o.id));
    // Said as soon as the answer is there: the re-read of the list that follows takes as long as the engine does.
    return (result: Result): boolean => {
      // A failed entry names its operation (`n`), not always the task: the position in the batch says which one.
      const failedIds = new Set<string>();
      for (const r of result.results) {
        if (r.ok) continue;
        const id = ops[r.n - 1]?.id ?? (r.error?.details as { id?: unknown } | undefined)?.id;
        if (typeof id === 'string') failedIds.add(id);
      }
      if (result.results.some((r) => !r.ok) && failedIds.size === 0) {
        // Which tasks failed is not known: the toast of the write says why, and nothing is taken off the marks.
        return false;
      }
      this.marks = this.marks.filter((id) => !sent.has(id) || failedIds.has(id));
      const undo = this.inverseOf(result);
      if (failedIds.size === 0) {
        this.say('ok', 'bulk.saved', { n: ops.length }, undo);
      } else {
        this.say('error', 'bulk.partial', { done: ops.length - failedIds.size, failed: failedIds.size }, undo);
      }
      return true;
    };
  }

  /**
   * A task of a saved view dropped from the group `from` onto the group `to` of `grouping` (`copy`: the Ctrl key, a
   * list of tags keeps the group it leaves). A marked task takes the other marked ones of the view with it, as one batch.
   * The operation is the one the engine names for the field (`dropOps`); what it cannot be is said, not sent. Says
   * whether it was sent.
   */
  async dropInView(
    id: string,
    grouping: Grouping,
    from: string,
    to: string,
    copy = false,
    inView: readonly TaskEntry[] = this.tasks,
  ): Promise<boolean> {
    // The area is no field of the file: the task moves (a new id, what names it is rewritten). As in the panel of the
    // overview the engine is asked first (a dry run, shown in a dialog), and only the confirmation moves the file, on the
    // version shown. Not moved yet, so nothing to announce here.
    if (grouping.mode === 'move_area') {
      if (this.refusedWhileSaving()) return false;
      if (to === NONE) {
        this.say('error', 'views.refused.required');
        return false;
      }
      // Only the marked tasks the view shows go with it, as for every other drop of a view.
      await this.askDropMove(id, to, this.marks.filter((m) => inView.some((t) => t.id === m)), true);
      return false;
    }
    const tags: TagEdit | undefined = grouping.mode === 'tags' ? { add: to === NONE ? [] : [to], remove: copy ? [] : [from] } : undefined;
    return this.dropTogether(id, inView, (one) => dropOps(one, grouping, from, to, copy), {
      blocks: grouping.field === 'status' && to === 'blocked',
      ...(tags ? { tags } : {}),
    });
  }

  /**
   * A task of a matrix dropped from the cell `from` onto the cell `to`: the row's field and the column's field in one
   * `set` (`cellDropOps`), with the marked ones of the view, as `dropInView` does for one field.
   */
  async dropInMatrix(id: string, rows: Grouping, columns: Grouping, from: Cell, to: Cell, inView: readonly TaskEntry[] = this.tasks): Promise<boolean> {
    const tagsOf = (g: Grouping, a: string, b: string): TagEdit | undefined =>
      g.mode === 'tags' && a !== b ? { add: b === NONE ? [] : [b], remove: [a] } : undefined;
    const tags = tagsOf(rows, from.row, to.row) ?? tagsOf(columns, from.column, to.column);
    const blocks = (rows.field === 'status' && to.row === 'blocked' && from.row !== to.row) || (columns.field === 'status' && to.column === 'blocked' && from.column !== to.column);
    return this.dropTogether(id, inView, (one) => cellDropOps(one, rows, columns, from, to), { blocks, ...(tags ? { tags } : {}) });
  }

  /**
   * What a drop in a view comes to for `id` and, when it is marked, the other marked tasks of the view: one batch of the
   * operations `dropFor` names, what it refuses said in words, blocked without a blocker asked for (one task) or refused
   * (several). Says whether the engine took every operation.
   */
  private async dropTogether(
    id: string,
    inView: readonly TaskEntry[],
    dropFor: (task: TaskEntry) => Drop,
    opts: { blocks: boolean; tags?: TagEdit },
  ): Promise<boolean> {
    if (this.refusedReadOnly() || this.refusedWhileSaving()) return false;
    const task = inView.find((t) => t.id === id);
    if (!task) return false;
    // Only the marked tasks the view shows go with it: a mark the person cannot see here is not moved from here.
    const together = this.marks.includes(id) ? inView.filter((t) => this.marks.includes(t.id)) : [task];
    // Blocked with nothing that blocks it is a warning of the engine: one task is asked for its blocker (as on the
    // board); several are not blocked behind the person's back.
    if (opts.blocks) {
      const bare = together.filter((t) => t.blocked_by.length === 0);
      if (bare.length > 0 && together.length === 1) {
        if (this.phase === 'ready') this.blocking = { id };
        return false;
      }
      if (bare.length > 0) {
        this.say('error', 'views.blocked_batch', { n: bare.length });
        return false;
      }
    }
    const ops: Op[] = [];
    for (const one of together) {
      const drop = dropFor(one);
      if (drop.kind === 'ops') ops.push(...drop.ops);
      // A task of the batch that already is where it goes is no refusal of the others.
      else if (drop.kind === 'refused' && drop.reason === 'same' && one.id !== id) continue;
      else {
        this.say('error', `views.refused.${drop.kind === 'refused' ? drop.reason : 'read_only'}` as Key);
        return false;
      }
    }
    if (ops.length === 0) return false;
    const batch = together.length > 1 ? { onAnswer: this.batchAnswer(ops as { id: string }[]) } : {};
    const result = await this.write(ops, { ...(opts.tags ? { tags: opts.tags } : {}), ...batch });
    // Moved only when the engine took every operation: a refusal is told by the toast, not announced as a move.
    return result !== null && result.results.every((r) => r.ok);
  }

  /**
   * Ask the engine, in a dry run (one for every `MOVE_MAX` of them), what moving every marked task to `toArea` would
   * do: per task the new id, the reasons it cannot be made (a taken slug, an unknown area) and how many places follow. Nothing is written. Null when
   * nothing is to be moved or the engine could not be asked.
   */
  async previewBulkMove(toArea: string, ids: readonly string[] = this.marks): Promise<MoveCheck[] | null> {
    if (this.readOnly) {
      this.#sayReadOnly();
      return null;
    }
    const ops = bulkMoveOps(this.tasks, ids, toArea);
    if (ops.length === 0) return [];
    try {
      const result = await this.sendOps(ops, true);
      return moveChecks(ops, result.results);
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        this.say('error', 'write.invalid', { message: error.message });
      } else {
        this.say('error', 'move.unknown');
      }
      return null;
    }
  }

  /**
   * Move the marked tasks the dry run let through (`checks` without a reason) to `toArea`, as ONE request up to
   * `MOVE_MAX` of them (more: one after the other) with one `move_area` each, each with the version that was shown.
   * Not all-or-nothing: a task that changed meanwhile fails alone and is told. A moved task keeps its mark under its new id, and the selection follows it; a failed one stays
   * marked. Taking it back is the inverses the engine gave. Says how many were moved.
   */
  async bulkMove(toArea: string, checks: readonly MoveCheck[]): Promise<number> {
    const go = new Set(checks.filter((c) => c.reasons.length === 0 && c.newId !== '').map((c) => c.id));
    // A marked task that names another marked one goes first: the other's move rewrites its file.
    const ops = moveOrder(
      bulkMoveOps(this.tasks, this.marks, toArea).filter((o) => go.has(o.id)),
      checks,
    );
    if (ops.length === 0) {
      this.say('ok', 'bulk.nothing');
      return 0;
    }
    const selectedBefore = this.selectedId;
    const moved = new Map<string, string>();
    const onAnswer = (result: Result): boolean => {
      let failed = 0;
      for (const r of result.results) {
        const id = ops[r.n - 1]?.id;
        if (r.ok && r.outcome === 'moved' && typeof r.new_id === 'string' && id) moved.set(id, r.new_id);
        else if (!r.ok) failed += 1;
      }
      this.marks = followMoves(this.marks, moved);
      // A read under way now may still bring the list of before: the new ids are kept from it.
      this.#arriving = { ids: new Set(moved.values()), before: this.#reads, late: 0 };
      // Not `inverseOf`: a later move of the batch may have rewritten a file whose inverse carries the version before.
      const undo = moveUndo(result.results);
      if (failed === 0) this.say('ok', 'bulk.moved', { n: moved.size }, undo);
      else {
        // The text of the engine says why, and a "rollback incomplete" names the files that could not be put back.
        const first = result.results.find((r) => !r.ok);
        const why = first?.error?.message ?? first?.error?.code ?? '';
        this.say('error', 'bulk.move_partial', { done: moved.size, failed, why }, undo);
      }
      return true;
    };
    await this.write(ops, { onAnswer });
    const next = selectedBefore === null ? undefined : moved.get(selectedBefore);
    if (next) this.select(next);
    return moved.size;
  }

  // ── the board ─────────────────────────────────────────────────────────

  /** The cards of the board: what the list shows, in a column for each status, in the engine's order. */
  get board() {
    return columnsOf(this.shown);
  }

  /** Send a move of a card, or say why it cannot be made (the order has no meaning across a priority border). */
  async moveCard(move: Move, said?: { key: Key; params: Record<string, string | number> }): Promise<void> {
    if (move.kind === 'prio') {
      if (this.phase === 'ready' && !this.saving) {
        this.repriority = { id: move.id, from: move.from, prio: move.prio, ops: move.ops };
      }
      return;
    }
    if (move.kind === 'refused') {
      if (move.reason === 'group') this.say('error', 'board.refused_group');
      else if (move.reason === 'edge') this.say('error', 'board.refused_edge');
      return;
    }
    await this.write([move.op], said ? { saidAs: () => said.key, saidWith: said.params, renumbers: true } : {});
  }

  cancelRepriority(): void {
    this.repriority = null;
  }

  /** Set the priority and place the card, as one batch (the way back is the inverse of both). */
  // ── the check of the vault, as a job ───────────────────────────────────

  /** The findings that hold: of tasks as they were when the check was made, and of what is no listed task. */
  get checkFindings(): Finding[] {
    return this.checkState.findings;
  }

  /** The findings of tasks that changed since the check: possibly resolved, shown as such. */
  get checkStale(): Finding[] {
    return this.checkState.stale;
  }

  /** How many tasks with findings changed or went away since the check. */
  get checkChanged(): number {
    return this.checkState.changed;
  }

  /** The findings that hold about the task `id`. */
  findingsFor(id: string): Finding[] {
    return this.checkState.findingsFor(id);
  }

  /** Whether the check that is done was made for a state the page never held (the vault changed while it ran). */
  get checkOutdated(): boolean {
    return this.checkState.outdated;
  }

  /** Open the check dialog on what the hub knows of the job. */
  openChecks(): Promise<void> {
    return this.checkState.open();
  }

  closeChecks(): void {
    this.checkState.close();
  }

  /** Start the check; it runs in the hub and the page goes on. */
  runCheck(refs: boolean): Promise<void> {
    return this.checkState.run(refs);
  }

  // ── the graph of a task ────────────────────────────────────────────────

  /** Show what `id` needs (or what waits for it) in the plan view. */
  openGraph(id: string, direction: 'needs' | 'unlocks' = 'needs'): void {
    // The graph is shown in the plan view: the float the button was pressed in closes, or it would stand over it.
    this.closePeek();
    this.graphState.open(id, direction);
  }

  closeGraph(): void {
    this.graphState.close();
  }

  /** Ask again for the graph that is open, after the vault changed (the old one stays until the new one is there). */
  reloadGraph(): void {
    this.graphState.reload();
  }

  // ── the estimate matrix ───────────────────────────────────────────────

  /** Open the matrix on the marked tasks, else on those the list shows. */
  openMatrix(): void {
    // One that is open keeps its draft: a second call (the palette) does not throw the choices away.
    // The matrix is there to write estimates: read only, it is not opened.
    if (this.phase !== 'ready' || !this.can('estimate') || this.matrix || this.refusedReadOnly()) return;
    // Along the rows of the list: grouped by area, the first tasks of the matrix are the first rows, not a pick of all areas.
    const ids = matrixIds(this.marks, this.listed);
    if (ids.length === 0) {
      this.say('ok', 'matrix.none');
      return;
    }
    const wanted = this.marks.length > 0 ? this.marks.length : this.shown.length;
    if (wanted > MATRIX_MAX) this.say('ok', 'matrix.cut', { n: MATRIX_MAX, total: wanted });
    this.matrixState.start(ids);
  }

  closeMatrix(): void {
    this.matrixState.close();
  }

  /** The tasks of the matrix that are still there, in the order they were asked for. */
  get matrixRows(): TaskEntry[] {
    return this.matrixState.rows;
  }

  /** How many tasks the draft would change (a cell equal to its file changes nothing). */
  get matrixChanges(): number {
    return this.matrixState.changes;
  }

  /** Choose a cell (or put it back with `undefined`); the figures are asked for again a moment later. */
  setCell(id: string, field: 'effort' | 'value', value: string | number | undefined): void {
    this.matrixState.setCell(id, field, value);
  }

  /**
   * Write the cells that differ from the files, in one batch, each task with the version that was shown. A task that
   * changed meanwhile fails alone and stays in the matrix with its cells; the others are written and leave the draft.
   */
  async applyMatrix(): Promise<void> {
    const ops = changesOf(this.matrixRows, this.matrixDraft);
    if (ops.length === 0) {
      this.say('ok', 'bulk.nothing');
      return;
    }
    const onAnswer = (result: Result): boolean => {
      const failed = failedIdsOf(ops, result.results);
      if (failed === null) return false;
      const sent = new Set(ops.map((o) => ('id' in o ? o.id : '')));
      const rest: Draft = {};
      for (const [id, cell] of Object.entries(this.matrixDraft)) {
        if (!sent.has(id)) {
          rest[id] = cell;
        } else if (failed.has(id)) {
          // The row shows the task as it is now (the list is read next): its cells are written with that version,
          // not with the old one, which would conflict again for ever.
          const { etag: _old, ...kept } = cell;
          rest[id] = kept;
        }
      }
      const undo = this.inverseOf(result);
      if (failed.size === 0) {
        this.say('ok', 'bulk.saved', { n: ops.length }, undo);
        this.closeMatrix();
      } else {
        this.matrixDraft = rest;
        this.say('error', 'bulk.partial', { done: ops.length - failed.size, failed: failed.size }, undo);
        void this.matrixState.ask();
      }
      return true;
    };
    await this.write(ops, { onAnswer });
  }

  async confirmRepriority(): Promise<void> {
    const asking = this.repriority;
    if (!asking) return;
    this.repriority = null;
    await this.write(asking.ops);
  }

  /**
   * A key or a drop of the board or the inbox that would write while a write is under way: it is refused aloud (an
   * error toast, in the alert region) instead of being dropped without a word. It is deliberately not buffered: a key
   * kept for later would act on a list the person has not seen yet (the write under way may move the card, or sort
   * the task out of the inbox). Nothing is drawn for the refused move: the board only ever shows the engine's state.
   */
  /**
   * The page shows the vault read only: a way into a change (a dialog, a form) is refused with the reason before it
   * opens, not after it was filled in. Says whether it refused.
   */
  private refusedReadOnly(): boolean {
    if (!this.readOnly || this.phase !== 'ready') return false;
    this.#sayReadOnly();
    return true;
  }

  /**
   * Whether a key that writes must be refused now: the page is read only, or a write is on its way (both say so in a
   * toast). For a view that writes with its own keys (the acceptance), as the inbox keys do.
   */
  refusesKeyWrite(): boolean {
    return this.refusedReadOnly() || this.refusedWhileSaving();
  }

  private refusedWhileSaving(): boolean {
    if (!this.saving || this.phase !== 'ready') return false;
    this.say('error', 'write.busy');
    return true;
  }

  /**
   * `id` dropped on a day of the calendar: its `due` date is set to `date`, or taken away for `null` (dropped on the
   * list of the tasks without a date). The engine judges the date (`start` after `due` is refused, in its words).
   */
  async dropOnDay(id: string, date: string | null): Promise<void> {
    if (this.refusedReadOnly() || this.refusedWhileSaving()) return;
    const task = this.tasks.find((t) => t.id === id);
    if (!task || (task.due ?? null) === date) return;
    await this.setField(id, 'due', date);
  }

  /**
   * The dates of `id` as the timeline moved them (a bar dragged, an end pulled, a field of its table): `start`, `due`
   * or both in one write, so that one undo takes the move back; `null` takes a date away. The engine judges them.
   */
  async setDates(id: string, dates: { start?: string | null; due?: string | null }): Promise<void> {
    if (this.refusedReadOnly() || this.refusedWhileSaving()) return;
    const task = this.tasks.find((t) => t.id === id);
    if (!task) return;
    const patch: Record<string, string | null> = {};
    if (dates.start !== undefined && (task.start ?? null) !== dates.start) patch['start'] = dates.start;
    if (dates.due !== undefined && (task.due ?? null) !== dates.due) patch['due'] = dates.due;
    if (Object.keys(patch).length === 0) return;
    await this.write([{ op: 'set', id, patch, ...(task.etag ? { if_match: task.etag } : {}) }]);
  }

  /** `id` dropped on `target`: before or after it. */
  async dropNear(id: string, target: { id: string; place: 'before' | 'after' }): Promise<void> {
    if (this.refusedWhileSaving()) return;
    const title = this.tasks.find((t) => t.id === id)?.title ?? id;
    await this.moveCard(placeNear(this.tasks, id, target, this.can('eff_prio')), {
      key: 'board.moved',
      params: { title },
    });
  }

  /** `id` one place up or down inside its group (`K` and `J`). */
  async stepCard(id: string, dir: 1 | -1): Promise<void> {
    const task = this.tasks.find((t) => t.id === id);
    // A card the filter hides is not moved behind the person's back.
    const column = task ? shownStatus(task) : undefined;
    if (!task || !isColumn(column) || !this.shown.some((t) => t.id === id)) return;
    if (this.refusedWhileSaving()) return;
    await this.moveCard(stepInGroup(this.board[column], id, dir), {
      key: dir === 1 ? 'board.moved_down' : 'board.moved_up',
      params: { title: task.title },
    });
  }

  /** The working order of an area (capability `work_order`): the engine's document, computed on each call. */
  workOrder(query: Parameters<Hub['workOrder']>[0], signal?: AbortSignal): Promise<WorkOrder> {
    return this.env.hub.workOrder(query, signal);
  }

  /**
   * What a move in the working order would do (a dry run: nothing is written): how many files the engine would write,
   * or why it does not take the place. Null when the page cannot write now (said in a toast) or the hub did not answer.
   */
  async previewOrderMove(op: Op): Promise<{ ok: true; writes: number } | { ok: false; message: string } | null> {
    if (this.refusesKeyWrite() || this.phase !== 'ready') return null;
    try {
      const result = await this.env.hub.ops({ client_op_id: this.opId(), dry_run: true, ops: [op] });
      const entry = result.results[0];
      if (!entry) return null;
      if (!entry.ok) return { ok: false, message: entry.error?.message ?? entry.error?.code ?? '' };
      return { ok: true, writes: entry.writes ?? 0 };
    } catch (error) {
      this.say('error', 'write.failed', { code: error instanceof ApiError ? error.code : 'offline' });
      return null;
    }
  }

  /** Send a move in the working order; the toast carries the way back for every file it wrote. */
  async moveInOrder(op: Op): Promise<Result | null> {
    if (this.refusesKeyWrite()) return null;
    return this.write([op], { renumbers: true });
  }

  /** `id` into the column of `status` (a drop on a column, `H` and `L`). */
  async dropOnColumn(id: string, status: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === id);
    if (!task || shownStatus(task) === status || !isColumn(status)) return;
    if (this.refusedReadOnly() || this.refusedWhileSaving()) return;
    // A valid claim keeps the card under doing (shownStatus): another status in the file would not move it, only a
    // decision would. Nothing is written; the person learns who holds it.
    const claim = validClaim(task);
    if (claim && task.status !== 'decision' && status !== 'decision') {
      this.say('error', 'board.claimed', { title: task.title, by: claim.by });
      return;
    }
    if (task.status === status) return;
    // Blocked with nothing that blocks it is a warning of the engine: ask for the blocker first.
    if (status === 'blocked' && task.blocked_by.length === 0) {
      if (this.phase === 'ready' && !this.saving) this.blocking = { id };
      return;
    }
    // The words say where the card went (a status message, WCAG 4.1.3): the way back stays on the toast.
    await this.write(
      [{ op: 'set', id, patch: { status }, ...(task.etag ? { if_match: task.etag } : {}) }],
      {
        saidAs: () => 'board.moved_column',
        saidWith: { title: task.title, column: labelOf(this.lang, 'status', status) },
      },
    );
  }

  cancelBlock(): void {
    this.blocking = null;
  }

  /** The names in `ids` that are no open task of the vault (or the card itself). */
  unknownBlockers(ids: string[]): string[] {
    const self = this.blocking?.id;
    const known = new Set(this.tasks.map((t) => t.id));
    return ids.filter((id) => id === self || !known.has(id));
  }

  /** Block the card, by `ids` or by nothing the person can name. */
  async confirmBlock(blockers: string[]): Promise<void> {
    // The same id twice is one blocker.
    const ids = [...new Set(blockers)];
    const asking = this.blocking;
    if (!asking) return;
    this.blocking = null;
    const task = this.tasks.find((t) => t.id === asking.id);
    if (!task) return;
    await this.write([
      {
        op: 'set',
        id: asking.id,
        patch: { status: 'blocked', ...(ids.length > 0 ? { blocked_by: ids } : {}) },
        ...(task.etag ? { if_match: task.etag } : {}),
      },
    ]);
  }

  /**
   * One arrow of the plan graph: taken away (`remove`), or turned hard or soft (`toggle`). One `set` at the task that
   * waits, on the version shown; the engine says whether it may, and the toast takes it back.
   */
  async editEdge(edge: DepEdge, action: EdgeAction): Promise<void> {
    if (this.refusedReadOnly() || this.refusedWhileSaving()) return;
    const task = this.tasks.find((t) => t.id === edge.to);
    const op = task ? edgeOp(task, edge, action) : null;
    if (op) await this.write([op]);
  }

  /**
   * Make `to` wait for `from` (a drop of one task of the plan graph on another, or the keys): `from` into the
   * `blocked_by` of `to`, or into its `after`. One `set` on the version shown; a cycle is refused by the engine.
   */
  async connectEdge(from: string, to: string, kind: EdgeKind): Promise<void> {
    if (this.refusedReadOnly() || this.refusedWhileSaving()) return;
    const task = this.tasks.find((t) => t.id === to);
    const op = task ? connectOp(task, from, kind) : null;
    if (op) await this.write([op]);
  }

  /** Put a task into a phase of its plan ('' takes the phase away): a drop into a row of the graph by phase. */
  async setPhase(id: string, phase: string): Promise<void> {
    if (this.refusedReadOnly() || this.refusedWhileSaving()) return;
    const task = this.tasks.find((t) => t.id === id);
    const op = task ? phaseOp(task, phase) : null;
    if (op) await this.write([op]);
  }

  /** A card dropped on the zone for finished work: the same two steps as the button. */
  async dropOnDone(id: string): Promise<void> {
    if (!this.shown.some((t) => t.id === id)) return;
    if (this.refusedWhileSaving()) return;
    await this.startFinish(id);
  }

  /** `id` one column to the left or right. */
  async shiftColumn(id: string, dir: 1 | -1): Promise<void> {
    const task = this.tasks.find((t) => t.id === id);
    if (!task || !this.shown.some((t) => t.id === id)) return;
    if (this.refusedWhileSaving()) return;
    const to = neighbourColumn(shownStatus(task), dir);
    if (to) await this.dropOnColumn(id, to);
    // Past the last column lies the strip the mouse drops on to finish: the keyboard gets the same way (with the preview).
    else if (dir === 1) await this.startFinish(id);
  }

  /** The selection to the next card of its column (`j`, `k`). */
  moveSelectionInColumn(delta: number): void {
    const task = this.tasks.find((t) => t.id === this.selectedId);
    const status = task ? shownStatus(task) : undefined;
    if (!task || !isColumn(status)) {
      const first = COLUMNS.filter((c) => this.columnShown(c)).flatMap((c) => this.board[c])[0];
      if (first) this.select(first.id);
      return;
    }
    const column = this.board[status];
    const at = column.findIndex((t) => t.id === task.id);
    const next = column[at + delta];
    if (next) this.select(next.id);
  }

  /** Whether the cards of a column of the board are drawn: a folded column shows its head only. */
  columnShown(column: Column): boolean {
    return foldOf(this.folds.board, column) === 'open';
  }

  /** The selection to the same height in the column left or right (`h`, `l`); empty and folded columns are passed. */
  moveSelectionAcross(dir: 1 | -1): void {
    const task = this.tasks.find((t) => t.id === this.selectedId);
    const at = task ? shownStatus(task) : undefined;
    if (!task || !isColumn(at)) return;
    const board = this.board;
    const row = board[at].findIndex((t) => t.id === task.id);
    let col = neighbourColumn(at, dir);
    while (col !== null && (board[col].length === 0 || !this.columnShown(col))) col = neighbourColumn(col, dir);
    if (col === null) return;
    const target = board[col][Math.min(row, board[col].length - 1)];
    if (target) this.select(target.id);
  }

  /**
   * What the engine said against the plans the task being captured plays into (`touches`), shown at that field of the
   * form, which stays open; empty when it said nothing.
   */
  captureTouchesProblem = $state('');

  /**
   * What else the engine said in the same refusal as against `touches` (an `after` that names no task, say), shown in
   * the form, which stays open; empty when it said nothing else.
   */
  captureOtherProblem = $state('');

  /**
   * The task made, or null: the id of the first one when several areas are named (one task with the same text in
   * each, in one write, as `:Tasks new` does with `Area: a, b`).
   */
  async createTask(
    areas: string | readonly string[],
    title: string,
    fields: Record<string, unknown> = {},
    body = '',
  ): Promise<string | null> {
    const text = body.trim();
    const names = typeof areas === 'string' ? [areas] : [...new Set(areas)];
    if (names.length === 0) return null;
    // Another write is on its way (or the list is still read after it): `write` would send nothing. Refused and said,
    // and the form stays open with what was typed; closing it would drop the title without a word.
    if (this.refusedWhileSaving()) return null;
    this.captureTouchesProblem = '';
    this.captureOtherProblem = '';
    let refusedTouches = false;
    const result = await this.write(
      names.map((area) => ({
        op: 'new' as const,
        area,
        title,
        ...(Object.keys(fields).length > 0 ? { fields } : {}),
        // A text replaces the sections of the template; none keeps them.
        ...(text !== '' ? { body: text } : {}),
      })),
      {
        undoable: false,
        // A refusal of the plans it plays into is said at that field of the form, which stays open with what was
        // typed (a toast would lie under the dialog's backdrop); only when no task was made.
        onAnswer: (answer) => {
          const words = answer.results.some((r) => r.ok) ? null : touchesRefusal(answer);
          if (words === null) return false;
          this.captureTouchesProblem = words.touches;
          this.captureOtherProblem = words.others;
          refusedTouches = true;
          return true;
        },
      },
    );
    if (refusedTouches) return null;
    const created = result?.results.find((r) => r.ok && r.outcome === 'created')?.id;
    this.capturing = false;
    // The new task in its float over the list; `c` there captures the next one (App.svelte), so that one task after the
    // other is written with c, its title and Enter.
    if (created) {
      this.reveal(created);
    }
    return created ?? null;
  }

  /** The link of the screenshot attached last, to put into the text of its task (shown in its detail). */
  attached = $state<{ id: string; link: string } | null>(null);

  /**
   * Attach the image on the clipboard of the hub's machine to `id`, else its newest screenshot: the engine's `attach`,
   * as `:Tasks attach` does in the editor. Only a clipboard without an image asks for the screenshot (the engine says
   * `invalid_argument` for any failure, a tool that is missing or a clipboard that is locked too: those are told, and
   * no other image is taken in their place). There is nothing to take back (the engine gives no inverse). True when
   * one was attached.
   */
  async attachScreenshot(id: string): Promise<boolean> {
    for (const from of ['clipboard', 'latest'] as const) {
      let none = false;
      const result = await this.write([{ op: 'attach', id, from }], {
        undoable: false,
        onAnswer: (answer) => {
          const entry = answer.results[0];
          if (entry?.ok) {
            this.say('ok', from === 'clipboard' ? 'attach.done' : 'attach.done_latest', { asset: entry.asset ?? '' });
            return true;
          }
          if (entry?.error?.code === 'invalid_argument' && (from === 'latest' || clipboardHoldsNoImage(entry.error.message))) {
            none = true;
            return true;
          }
          return false;
        },
      });
      const entry = result?.results[0];
      if (entry?.ok) {
        this.attached = entry.link ? { id: entry.id ?? id, link: entry.link } : null;
        return true;
      }
      if (!none) return false;
    }
    this.say('error', 'attach.none');
    return false;
  }

  /**
   * Attach what a form gathered to `id` once the task, plan or project is made: each file (to the folder of its kind),
   * then the image of the clipboard (else the newest screenshot). One after another, each told as it goes; one that
   * fails does not stop the others.
   */
  async attachAll(id: string, files: readonly File[], screenshot: boolean): Promise<void> {
    for (const file of files) await this.attachFile(id, file, kindOfFile(file));
    if (screenshot) await this.attachScreenshot(id);
  }

  /** The task a file is on its way to, while one is. */
  uploading = $state<string | null>(null);

  /**
   * What the camera or the screen took and is not attached yet (`AttachBar`): kept by the page, not by the bar, so that
   * closing the detail or opening another task does not lose a recording. Gone with the tab.
   */
  keptCaptures = $state<Taken[]>([]);

  /**
   * Attach a file from this computer to `id`: it goes through the hub, and the engine makes it an asset of the task (a
   * plain task becomes a folder task). One file at a time. There is nothing to take back (the engine gives no inverse).
   * `kind` names the folder of the task it goes to (`assets/videos/`, `assets/images/`, `assets/screenshots/`); without
   * it the file lies in `assets/` itself. True when it was attached.
   */
  async attachFile(id: string, file: File, kind?: AssetKind): Promise<boolean> {
    return (await this.attachFileAsset(id, file, kind)) !== null;
  }

  /** `attachFile`, answering the path of the asset below the folder (`assets/images/x.png`), or null when it failed. */
  async attachFileAsset(id: string, file: File, kind?: AssetKind): Promise<string | null> {
    if (this.refusedReadOnly() || this.uploading !== null) return null;
    this.uploading = id;
    try {
      const result = await this.env.hub.upload(id, file, kind);
      const entry = result.results[0];
      if (!entry?.ok) {
        this.say('error', 'write.failed', { code: entry?.error?.code ?? 'failed' });
        return null;
      }
      this.attached = entry.link ? { id: entry.id ?? id, link: entry.link } : null;
      // A write like any other: what shows the item reads it again (the meeting page offers the new picture as its
      // cover, the detail lists the asset); the Markdown may be unchanged, so no change of the vault would tell them.
      this.writes += 1;
      this.say(
        'ok',
        result.large_for_git ? 'attach.file_done_large' : 'attach.file_done',
        { asset: entry.asset ?? '' },
      );
      return typeof entry.asset === 'string' ? entry.asset : '';
    } catch (error) {
      const known = error instanceof ApiError ? UPLOAD_REFUSALS.get(error.code) : undefined;
      if (known) this.say('error', known);
      else this.say('error', 'write.failed', { code: error instanceof ApiError ? error.code : 'offline' });
      return null;
    } finally {
      this.uploading = null;
    }
  }

  async startFinish(id: string): Promise<void> {
    if (this.refusedReadOnly() || this.saving || this.phase !== 'ready' || this.#finishPending) return;
    // From the preview to the answer of the write: a second press while the first is on its way does nothing (without
    // the question it would write the finish twice).
    this.#finishPending = true;
    const task = this.tasks.find((t) => t.id === id);
    const held = task ? claimClass(task, this.claimName) : 'none';
    try {
      const preview = await this.env.hub.donePreview(id, held === 'own' ? this.claimName : '');
      if (preview.already) {
        this.say('ok', 'done.already');
        return;
      }
      // Without the question the finish is written at once with the engine's confirmation, but only where the toast
      // can take all of it back: what closes a plan or a project, ticks steps or starts or ends a round of a routine
      // has no way back (`inverseOf`), so the dialog says it first; so does a finish that starts a routine waiting for
      // it, and every finish of an engine that cannot say so. A preview without a token is shown too: the dialog says
      // why the task cannot be finished.
      if (!this.confirmDone && preview.confirm && quietFinish(preview, { routinesKnown: this.can('done_preview_routines') })) {
        await this.finishNow(id, preview.confirm);
        return;
      }
      this.finishing = { id, preview };
    } catch (error) {
      if (task && held === 'foreign' && error instanceof ApiError && error.code === 'conflict') {
        this.say('error', 'claim.foreign', { title: task.title, by: task.claim?.by ?? '', until: task.claim?.until ?? '' });
      } else this.say('error', 'write.failed', { code: error instanceof ApiError ? error.code : 'offline' });
    } finally {
      this.#finishPending = false;
    }
  }

  cancelFinish(): void {
    this.finishing = null;
  }

  /** `remind` (`+7d`, a date) sets a reminder on the finished task. */
  async confirmFinish(remind?: string): Promise<void> {
    const finishing = this.finishing;
    if (!finishing?.preview.confirm) return;
    this.finishing = null;
    await this.finishNow(finishing.id, finishing.preview.confirm, remind);
  }

  /** Write the finish the engine confirmed in its preview. */
  private async finishNow(id: string, confirm: string, remind?: string): Promise<void> {
    await this.write(
      [{ op: 'done', id, confirm, ...(remind ? { remind } : {}) }],
      // The way back is to bring the task back (see `inverseOf`); there is none for a finish that closed a plan, so
      // the learning paths that plan leaves open can take its place in the message.
      {
        onAnswer: (answer) => {
          const entry = answer.results[0];
          if (!entry?.ok || !entry.paths_open) return false;
          const paths = entry.paths_open.join(', ');
          const project = entry.projects_closed?.[0];
          if (project === undefined) this.say('ok', 'project.closed_paths', { paths });
          else this.say('ok', 'project.closed_with_paths', { project, paths });
          return true;
        },
      },
    );
  }

  /** One task with its body, for the acceptance view (the detail pane keeps its own). */
  readTask(id: string): Promise<TaskDocument> {
    return this.env.hub.task(id);
  }

  /** The text of a snapshot a test-sheet block names; the hub reads it from the plugin checkouts. */
  readSheetSnapshot(name: string): Promise<string> {
    return this.env.snapshots ? this.env.snapshots.read(name) : this.env.hub.sheetSnapshot(name);
  }

  /** Whether this page asks the person for the folder of the plugin checkouts. */
  get canChooseCheckouts(): boolean {
    return this.env.snapshots !== undefined;
  }

  /** Ask for that folder; whether there is one now. */
  chooseCheckouts(): Promise<boolean> {
    return this.env.snapshots?.choose() ?? Promise.resolve(false);
  }

  /** Show the file of a task in Neovim. The hub starts the window; the answer says when it could not. */
  async openInEditor(id: string, kind?: 'competence'): Promise<void> {
    try {
      await this.env.hub.openInEditor(id, kind);
      this.say('ok', 'editor.opened');
    } catch (error) {
      const message = error instanceof ApiError ? error.message : '';
      this.say('error', 'editor.failed', { message });
    }
  }

  /** Open a conflict copy the last check found in Neovim: the person compares and deletes, the page does neither. */
  async openFinding(file: string): Promise<void> {
    if (import.meta.env.MODE === 'web') return;
    try {
      await this.env.hub.openFinding(file);
      this.say('ok', 'editor.opened');
    } catch (error) {
      const message = error instanceof ApiError ? error.message : '';
      this.say('error', 'editor.failed', { message });
    }
  }

  /** Bring a finished task back (the reminder of a finished task offers it). */
  async reopen(id: string): Promise<void> {
    await this.write([{ op: 'reopen', id }], { undoable: false });
  }

  /** Remember the widths of the columns of the list (on every change: a drag ends with the last one). */
  setListColumns(columns: ListColumns): void {
    this.listColumns = columns;
    safe(() => this.env.prefs.setItem('tasks-desktop.list-columns', serializeColumns(columns)));
  }

  /** Draw the plan as stages or as a graph, or compare the plans, and remember the choice. */
  setPlanDisplay(display: PlanDisplay): void {
    this.planDisplay = display;
    safe(() => this.env.prefs.setItem('tasks-desktop.plan-display', display));
  }

  /** The name this browser reserves tasks under (`''`: none, every valid claim is somebody else's), kept. */
  setClaimName(text: string): void {
    this.claimName = cleanClaimName(text);
    safe(() => this.env.prefs.setItem('tasks-desktop.claim-name', this.claimName));
  }

  /** Whether the page can take and give back claims: the engine keeps them (`claims`) and it writes (`ops`). */
  get canClaim(): boolean {
    return this.can('claims') && this.can('ops') && this.claimsNote !== 'claims_read_only';
  }

  /** Why the page shows no claims or takes none (the web variant on a git clone), or null: a key of the texts. */
  get claimsNote(): 'claims_read_only' | 'claims_elsewhere' | 'claims_unreadable' | null {
    for (const note of ['claims_read_only', 'claims_elsewhere', 'claims_unreadable'] as const) {
      if (this.capabilities?.includes(note)) return note;
    }
    return null;
  }

  /**
   * The action "claim" on `id` (a row, the context menu, the detail): takes the task under this browser's name, or gives
   * back a claim of that name. Without a name it says where the name is set; a valid claim of somebody else is not
   * passed over: the page names its holder and its end, and nothing is sent. The engine judges the write (a claim that
   * came in between is its `conflict`).
   */
  async toggleClaim(id: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === id);
    if (!task || !this.canClaim) return;
    const me = this.claimName;
    const step = claimStep(task, me);
    if (step === 'no_name') {
      this.say('error', 'claim.no_name');
      return;
    }
    if (step === 'foreign') {
      this.say('error', 'claim.foreign', { title: task.title, by: task.claim?.by ?? '', until: task.claim?.until ?? '' });
      return;
    }
    await this.write([{ op: step, id, by: me }], {
      saidAs: () => (step === 'claim' ? 'claim.taken' : 'claim.released'),
      saidWith: { title: task.title, by: me },
    });
  }

  /** Let the own claim on `id` end the engine's default time (four hours) from now; one that ran out, or is somebody else's, is left alone. */
  async renewClaim(id: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === id);
    if (!task || !this.canClaim || claimClass(task, this.claimName) !== 'own') return;
    await this.write([{ op: 'claim', id, by: this.claimName, renew: true }], {
      saidAs: () => 'claim.renewed',
      saidWith: { title: task.title },
    });
  }

  /** Sort the comparison of plans, and remember it. */
  setCompareSort(sort: CompareSort): void {
    this.compareSort = sort;
    safe(() => this.env.prefs.setItem('tasks-desktop.compare-sort', serializeCompareSort(sort)));
  }

  /** Show the competence map as a picture or as a table, and remember the choice. */
  setPathMapMode(mode: 'map' | 'list'): void {
    this.pathMapMode = mode;
    safe(() => this.env.prefs.setItem('tasks-desktop.pathmap-mode', mode));
  }

  /** Hide the finished paths and projects of the competence map (or show them again), and remember it. */
  setPathMapHideDone(hide: boolean): void {
    this.pathMapHideDone = hide;
    safe(() => this.env.prefs.setItem('tasks-desktop.pathmap-hide-done', hide ? '1' : '0'));
  }

  /** Lay the rows of the plan graph by stage or by phase, and remember the choice. */
  setGraphRows(rows: 'stage' | 'phase'): void {
    this.graphRows = rows;
    safe(() => this.env.prefs.setItem('tasks-desktop.graph-rows', rows));
  }

  /**
   * Keep the order of one row of the plan graph (`ids`), or forget it (`null`); `row` null forgets every row of the
   * plan. Nothing of the vault changes.
   */
  setGraphOrder(plan: string, row: string | null, ids: string[] | null): void {
    const rows = { ...(this.graphOrder[plan] ?? {}) };
    if (row === null) for (const key of Object.keys(rows)) delete rows[key];
    else if (ids === null) delete rows[row];
    else rows[row] = ids;
    const next = { ...this.graphOrder };
    if (Object.keys(rows).length > 0) next[plan] = rows;
    else delete next[plan];
    this.graphOrder = next;
    safe(() => this.env.prefs.setItem('tasks-desktop.graph-order', JSON.stringify(next)));
  }

  /** Set the folds of the blocks of one view, and remember them. */
  setFolds(view: FoldView, folds: Folds): void {
    this.folds = { ...this.folds, [view]: folds };
    safe(() => this.env.prefs.setItem('tasks-desktop.folds', serializeFolds(this.folds)));
  }

  /** Give a block a size of its own, or the size of the layout back with `null`, and remember it. */
  setTileSize(key: string, size: Size | null): void {
    this.tileSizes = withSize(this.tileSizes, key, size);
    safe(() => this.env.prefs.setItem('tasks-desktop.sizes', serializeSizes(this.tileSizes)));
  }

  /** Show the grip of one block, or take it away again (a second press on the same block). */
  toggleSizing(key: string): void {
    this.sizing = this.sizing === key ? null : key;
  }

  /** Hold the fields of the detail until they are saved (`manual`), or write each at once (`auto`). Drafts stay. */
  setSaveMode(mode: 'auto' | 'manual'): void {
    this.saveMode = mode;
    safe(() => this.env.prefs.setItem('tasks-desktop.save-mode', mode));
  }

  /**
   * The unsaved changes of a task (empty when there are none). Only in `manual`: after a switch to `auto` the drafts
   * are kept but not shown, and come back with `manual`.
   */
  draftOf(id: string): Readonly<Record<string, FieldValue>> {
    return this.saveMode === 'manual' ? (this.drafts[id] ?? {}) : {};
  }

  /** Whether any task has unsaved changes (the page asks before it is closed). */
  get hasDrafts(): boolean {
    // A draft of a task that is not in the list any more (finished, removed outside) cannot be saved: not asked about.
    return this.saveMode === 'manual' && this.tasks.some((t) => Object.hasOwn(this.drafts, t.id));
  }

  /**
   * A field of the detail changed: written at once (`auto`), or held in the task's draft (`manual`). A value that is
   * what the file has takes the key out of the draft again.
   */
  async editField(id: string, key: string, value: FieldValue): Promise<void> {
    if (this.saveMode === 'auto') return this.setField(id, key, value);
    const task = this.tasks.find((t) => t.id === id);
    if (!task) return;
    const next = { ...this.draftOf(id) };
    if (Object.keys(next).length === 0) this.draftBase[id] = task.etag;
    if (sameField(value, (task as unknown as Record<string, unknown>)[key])) delete next[key];
    else next[key] = value;
    this.setDraft(id, next);
  }

  /** Whether a file of a cloud folder can be attached: only the hub of this PC knows those folders. */
  get canCloudFolders(): boolean {
    return this.machineActions && this.can('cloud_refs');
  }

  /**
   * Change the files of cloud folders the task names (`cloud_refs`), written at once in every way of saving: the list is
   * no field of the form. `change` gets the list as it is now; null: nothing to do.
   */
  async setCloudRefs(id: string, change: (all: readonly string[]) => string[] | null): Promise<'written' | 'same' | 'failed'> {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) return 'failed';
    const list = change(task.cloud_refs ?? []);
    if (list === null) return 'same';
    const patch = { cloud_refs: list.length === 0 ? null : list };
    const result = await this.write([{ op: 'set', id, patch, ...(task.etag ? { if_match: task.etag } : {}) }]);
    return result?.results.every((r) => r.ok) ? 'written' : 'failed';
  }

  /**
   * Several fields of the detail changed together (a new plan takes the phase of the old one away): one write at once
   * (`auto`), or each held in the draft (`manual`), as `editField` does for one.
   */
  async editFields(id: string, patch: Record<string, FieldValue>): Promise<void> {
    const keys = Object.keys(patch);
    if (keys.length === 1) return this.editField(id, keys[0]!, patch[keys[0]!]!);
    if (this.saveMode === 'manual') {
      for (const key of keys) await this.editField(id, key, patch[key]!);
      return;
    }
    const task = this.tasks.find((t) => t.id === id);
    if (!task || keys.length === 0) return;
    await this.write([{ op: 'set', id, patch, ...(task.etag ? { if_match: task.etag } : {}) }]);
  }

  private setDraft(id: string, draft: Record<string, FieldValue>): void {
    const all = { ...this.drafts };
    if (Object.keys(draft).length === 0) {
      delete all[id];
      delete this.draftBase[id];
    } else all[id] = draft;
    this.drafts = all;
  }

  /** The task moved to another id (`move_area`, made by this page): its draft goes with it, on the moved file. */
  private moveDraft(from: string, to: string): void {
    const draft = this.drafts[from];
    if (!draft || from === to) return;
    const all = { ...this.drafts, [to]: draft };
    delete all[from];
    this.drafts = all;
    delete this.draftBase[from];
    this.draftBase[to] = this.tasks.find((t) => t.id === to)?.etag;
  }

  /** Throw the unsaved changes of a task away: the fields show the file again. */
  discardDraft(id: string): void {
    this.setDraft(id, {});
  }

  /**
   * Write the unsaved changes of a task in one request, against the version of the file that was shown (`if_match`).
   * The draft is dropped only when the engine wrote it; a refusal (the file changed meanwhile) keeps it, and the page
   * reads the task again, so a second save is against the new version. Says whether it was written.
   */
  async saveDraft(id: string): Promise<boolean> {
    // A copy: the draft may change while the write is under way.
    const patch = { ...this.draftOf(id) };
    const task = this.tasks.find((t) => t.id === id);
    if (!task || Object.keys(patch).length === 0) return false;
    const base = Object.hasOwn(this.draftBase, id) ? this.draftBase[id] : task.etag;
    // The entries of the conflict center now: a refusal of this save adds one (or replaces the one of the same change).
    const conflictsBefore = new Set(this.conflicts);
    const result = await this.write([{ op: 'set', id, patch, ...(base ? { if_match: base } : {}) }]);
    if (result?.ok !== true) {
      // The file moved on since the draft was made: the change now lives in the conflict center (to try again or
      // throw away there), and the fields show the file, as after any refused change. Another refusal (a value the
      // engine does not take) keeps the draft to be put right.
      if (this.conflicts.some((c) => c.id === id && !conflictsBefore.has(c))) this.discardDraft(id);
      return false;
    }
    // What was saved is not a draft any more; a field changed again while the write was under way stays one.
    this.setDraft(id, Object.fromEntries(Object.entries(this.draftOf(id)).filter(([k, v]) => !Object.hasOwn(patch, k) || !sameField(v, patch[k] ?? null))));
    return true;
  }

  setAreaSplit(on: boolean): void {
    this.areaSplit = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.area-split', on ? 'on' : 'off'));
  }

  setGroupAreas(on: boolean): void {
    this.groupAreas = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.group-areas', on ? 'on' : 'off'));
  }

  /** How long a message stays before it goes away by itself (`TOAST_HIDE_CHOICES`); 0 keeps it until closed. */
  setToastHide(seconds: number): void {
    this.toastHide = parseToastHide(String(seconds));
    safe(() => this.env.prefs.setItem('tasks-desktop.toast-hide', String(this.toastHide)));
  }

  /** Whether an error message stays until it is closed (on as the page comes). */
  setToastErrorsStay(on: boolean): void {
    this.toastErrorsStay = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.toast-errors-stay', on ? 'on' : 'off'));
  }

  setZebra(on: boolean): void {
    this.zebra = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.zebra', on ? 'on' : 'off'));
  }

  setCopyFormat(format: CopyFormat): void {
    this.copyFormat = format;
    safe(() => this.env.prefs.setItem(COPY_FORMAT_KEY, format));
  }

  /** Whether finishing a task asks first; kept in this browser. */
  setConfirmDone(on: boolean): void {
    this.confirmDone = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.confirm-done', on ? 'on' : 'off'));
  }

  /** How a date of a task is shown; kept in this browser. */
  setDateFormat(format: DateFormat): void {
    this.dateFormat = parseDateFormat(format);
    safe(() => this.env.prefs.setItem('tasks-desktop.date-format', this.dateFormat));
  }

  /** `text` (a date of a task, as the vault writes it) as the person chose to see dates. */
  showDate(text: string): string {
    return showDate(text, this.dateFormat, this.lang, this.today);
  }

  /** How close the rows of the lists stand; kept in this browser. */
  setDensity(density: Density): void {
    this.density = parseDensity(density);
    safe(() => this.env.prefs.setItem('tasks-desktop.density', this.density));
  }

  /**
   * Switch the system notices for due reminders on or off. Switching on asks the browser for the permission (inside
   * the click that calls this); when it is not given the switch stays off and a toast says why. Switched on, what is
   * due is told at once (`tellDueReminders`).
   */
  async setDeskNotice(on: boolean): Promise<void> {
    const notify = this.env.notify;
    if (on) {
      if (!notify) return void this.say('error', 'desk_notice.unsupported');
      let permission = notify.permission();
      if (permission === 'default') permission = await notify.request();
      this.deskNoticePermission = permission;
      if (permission !== 'granted') return void this.say('error', 'desk_notice.denied');
    }
    this.deskNotice = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.desk-notice', on ? 'on' : 'off'));
    if (on) this.tellDueReminders();
  }

  /**
   * Tell the reminders that are due now by a system notice, each once (what was told today is kept in the prefs, so a
   * page opened again does not tell it twice). Called on a clock while the page is open; silent when the notices are
   * off, not allowed, or the list is not read yet.
   */
  tellDueReminders(): void {
    const notify = this.env.notify;
    if (!this.deskNotice || !notify || notify.permission() !== 'granted' || !this.snapshot) return;
    const now = new Date(this.env.now());
    const today = localToday(now);
    this.today = today;
    // What was told today is read from the prefs at every look, not kept: a second tab of the page (same prefs) has
    // told some of it meanwhile, and a page that stands open over midnight drops the day before.
    const told = parseTold(safe(() => this.env.prefs.getItem('tasks-desktop.desk-notice-told')), today);
    const due = noticesDue(reminderRows(this.tasks, this.snapshot.reminders, today), now, today, told);
    for (const notice of due) {
      const { named, more } = namedTitles(notice);
      const title = notice.kind === 'at' ? named[0]! : translate(this.lang, 'desk_notice.day_title', { n: notice.titles.length });
      const body =
        notice.kind === 'at'
          ? translate(this.lang, 'desk_notice.at_body')
          : named.join(' · ') + (more > 0 ? translate(this.lang, 'desk_notice.more', { n: more }) : '');
      notify.show(title, body, notice.tag, () => this.setView('reminders'));
      for (const key of notice.keys) told.add(key);
    }
    if (due.length > 0) safe(() => this.env.prefs.setItem('tasks-desktop.desk-notice-told', stringifyTold(today, told)));
  }

  setRowActions(prefs: RowActionPrefs): void {
    this.rowActions = prefs;
    safe(() => this.env.prefs.setItem('tasks-desktop.row-actions', serializeRowActions(prefs)));
  }

  /**
   * The ids of the learning tasks while they are hidden, else none: what a list of the engine that names tasks by id
   * (the next tasks of the overview) is narrowed with.
   */
  get hiddenLearning(): ReadonlySet<string> {
    return this.learningHidden ? learningIds(this.tasks) : NO_IDS;
  }

  setLearningHidden(on: boolean): void {
    this.learningHidden = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.hide-learning', on ? 'on' : 'off'));
    // An engine that leaves them out is asked again; one that cannot gives the same answer, and is not.
    if (this.view === 'today' && this.phase === 'ready' && this.capabilities?.includes('next_not_category')) {
      void this.loadNext();
    }
  }

  /** The switch "Show XP, levels and rewards" of the learning paths, kept in this browser. */
  setGamification(on: boolean): void {
    this.gamification = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.gamification', on ? 'on' : 'off'));
  }

  /** The setting "Icons of the categories", kept in this browser. */
  setCategoryIcons(prefs: CategoryIconPrefs): void {
    this.#takeCategoryIcons(prefs);
    safe(() => this.env.prefs.setItem(CATEGORY_ICONS_KEY, serializeCategoryIcons(prefs)));
  }

  #takeCategoryIcons(prefs: CategoryIconPrefs): void {
    this.categoryIconPrefs = prefs;
    this.categoryIcons = categoryIconsOf(prefs);
  }

  /**
   * Whether a level reached in path `id` is news: the highest level said so far is kept in this browser. The first look
   * at a path only notes its level (a path opened at level 2 is no news); a higher one later is said once.
   */
  levelNews(id: string, level: number): boolean {
    const raw = safe(() => this.env.prefs.getItem('tasks-desktop.levels-seen')) ?? null;
    let seen: Record<string, number> = {};
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) seen = parsed as Record<string, number>;
    } catch {
      seen = {};
    }
    const before = typeof seen[id] === 'number' ? seen[id] : undefined;
    if (before !== undefined && level <= before) return false;
    seen[id] = level;
    safe(() => this.env.prefs.setItem('tasks-desktop.levels-seen', JSON.stringify(seen)));
    return before !== undefined;
  }

  setBarAreas(on: boolean): void {
    this.barAreas = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.bar-areas', on ? 'on' : 'off'));
  }

  /**
   * Whether the page offers its AI functions (the button of a task, menu entries, commands of the palette): only where
   * ai-desktop is found and the person did not turn them off. AI does not push itself forward.
   */
  get aiFeatures(): boolean {
    return this.aiWanted && this.aiFound;
  }

  /** ai-desktop is on this machine: installed, or running (a build started from its checkout has no installer). */
  get aiFound(): boolean {
    return this.aiDesktop !== null && (this.aiDesktop.installed || this.aiDesktop.running);
  }

  /** The switch "Show AI functions" of the Options menu, kept in this browser. */
  setAiWanted(on: boolean): void {
    this.aiWanted = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.ai', on ? 'on' : 'off'));
  }

  /**
   * What a job may ask of the agent for a task of `status`: always the hand-over; a review only of a finished task, the
   * preparation of a decision only of a task that waits for one (the hub checks it again).
   */
  agentKinds(status: string | undefined): AgentKind[] {
    return [
      'handoff',
      ...(status === 'done' ? (['review-done'] as const) : []),
      ...(status === 'decision' ? (['prepare-decision'] as const) : []),
    ];
  }

  /** Why "Hand to an agent" cannot be used now, or null: one task at a time (several marked tasks go later, if at all). */
  get agentBlocked(): Key | null {
    return this.marks.length > 1 ? 'agent.one_only' : null;
  }

  /**
   * Where the job of an agent can be looked at: the dashboard of the running ai-desktop at that job, or null (ai-desktop
   * is not running, the AI functions are off, or its port is not known).
   */
  agentJobUrl(job: string): string | null {
    const found = this.aiDesktop;
    if (!this.aiFeatures || !found?.running || !found.port) return null;
    return agentDashboardUrl(found.port, job, null);
  }

  /**
   * Open the dashboard of ai-desktop at a job in a tab of its own, signed in: the hub fetches a one-time ticket (it holds
   * the control secret) which goes into the fragment of the address. The tab is opened in the click itself, before the
   * answer, so that the browser does not take it for a popup; no ticket (an older ai-desktop): the address as it is.
   */
  async openAgentJob(job: string, open: () => AgentTab | null): Promise<void> {
    const url = this.agentJobUrl(job);
    if (url === null) return;
    const tab = open();
    if (!tab) return;
    const found = this.aiDesktop;
    tab.go(found?.port ? agentDashboardUrl(found.port, job, await this.env.hub.agentTicket()) : url);
  }

  /**
   * The feedback of the agents as one line: the first change in words ("Finished by agent ...: ..."), and how many more
   * came with the same list. Nothing to say: nothing is shown.
   */
  private sayAgentNews(news: readonly AgentNews[]): void {
    const [first] = news;
    if (!first) return;
    const text = translate(this.lang, `agent.news.${first.kind}` as Key, { job: first.job, title: first.title });
    if (news.length === 1) this.toast = { kind: 'ok', text };
    else this.toast = { kind: 'ok', text: translate(this.lang, 'agent.news.more', { first: text, n: news.length - 1 }) };
  }

  /** Is the area public or internal (ai-desktop may send it to a model in the cloud), not private or unclassified? */
  agentAreaShared(area: string): boolean {
    return cacheableClass(this.hubAreas.find((a) => a.name === area)?.data_class);
  }

  /** Open the dialog "Hand to an agent" for `id`: only where the AI functions are offered, one task at a time. */
  openAgent(id: string): void {
    if (!this.aiFeatures) return;
    const blocked = this.agentBlocked;
    if (blocked) {
      this.say('error', blocked);
      return;
    }
    this.agentFor = id;
  }

  closeAgent(): void {
    if (!this.agentSending) this.agentFor = null;
  }

  /**
   * Check a finished task against its acceptance (`review-done`) or prepare a task that waits for a decision
   * (`prepare-decision`): the job runs at once in ai-desktop, the dialog shows where it stands and then the answer the
   * engine took apart. Only where the AI functions are offered.
   */
  async startAnswer(id: string, kind: AnswerKind, title: string): Promise<void> {
    if (!this.aiFeatures) return;
    this.#answerConfirm?.(false);
    const run = ++this.#answerRun;
    const area = id.split('/')[0] ?? '';
    this.answer = { id, area, title, kind, phase: 'waiting' };
    const mine = () => run === this.#answerRun;
    const set = (patch: Partial<AnswerView>) => {
      if (mine() && this.answer) this.answer = { ...this.answer, ...patch };
    };
    try {
      const outcome = await runAnswer(this.env.hub, id, kind, {
        started: (job) => set({ job }),
        wanted: mine,
        confirm: () =>
          new Promise<boolean>((resolve) => {
            if (!mine()) return resolve(false);
            this.#answerConfirm = (yes) => {
              this.#answerConfirm = null;
              set({ phase: 'waiting' });
              resolve(yes);
            };
            set({ phase: 'confirm' });
          }),
        sleep: (ms) => this.env.sleep(ms),
        now: () => this.env.now(),
      });
      if (outcome.kind === 'answer') set({ phase: 'shown', answer: outcome.answer });
      else if (outcome.kind === 'failed') set({ phase: 'failed', why: outcome.why, ...(outcome.job ? { job: outcome.job } : {}) });
      else if (mine()) this.answer = null;
    } catch (error) {
      set({ phase: 'failed', why: error instanceof ApiError ? error.message : String(error) });
    }
  }

  /** The yes or no to sending the task of a private area to a model that is not local. */
  confirmAnswer(yes: boolean): void {
    this.#answerConfirm?.(yes);
  }

  /** Write the answer into the task (one `set_section` per section); it stays shown, its follow-up still to make. */
  async adoptAnswer(): Promise<void> {
    const view = this.answer;
    if (!view?.answer || view.phase !== 'shown') return;
    const result = await this.write(adoptOps(view.id, view.answer));
    if (result && result.results.every((r) => r.ok) && this.answer === view) {
      this.answer = { ...view, phase: 'adopted' };
    }
  }

  /** Make the follow-up task the review proposes, in the area of the reviewed task: only on this click. */
  async createFollowUp(): Promise<void> {
    const view = this.answer;
    const followUp = view?.answer?.followUp;
    if (!view || !followUp || view.followUpMade) return;
    const result = await this.write([followUpOp(view.area, followUp)], { undoable: false });
    const made = result?.results.find((r) => r.ok && r.outcome === 'created')?.id;
    if (made && this.answer?.id === view.id) this.answer = { ...this.answer, followUpMade: made };
  }

  /** Ends the watches of hand-overs (`handoffSummary.ts`); `stop()` calls it. */
  #handoffStop: (() => void) | null = null;

  /** Opens the dialog "Answer of the agent" on `view` (a hand-over's summary, from `handoffSummary.ts`). */
  showAnswer(view: AnswerView): void {
    this.#answerRun += 1;
    this.answer = view;
  }

  /**
   * Watch a hand-over (`handoff`, run at once) of the task `id` until it ends: its summary then opens in the dialog
   * "Answer of the agent" as a proposal, nothing is written until the person adopts it. The watch lives with this
   * page (`handoffSummary.ts`, loaded when the first one starts): a reload forgets it, the job stays in ai-desktop.
   */
  async watchHandoff(id: string, job: string): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    try {
      const lazy = await import('./handoffSummary');
      this.#handoffStop = lazy.stopHandoffs;
      await lazy.watchHandoffRun(
        {
          env: this.env,
          get answer() {
            return self.answer;
          },
          // Read when the job ends (up to hours later): the list may have been read again meanwhile.
          get tasks() {
            return self.tasks;
          },
          say: (kind, key, params) => this.say(kind, key, params),
          showAnswer: (view) => this.showAnswer(view),
        },
        id,
        job,
      );
    } catch {
      // The hub or ai-desktop is gone: the job stays in ai-desktop, the page has nothing to show.
    }
  }

  /** Close the dialog: a job still watched is left to ai-desktop (it stays in its dashboard). */
  closeAnswer(): void {
    this.#answerRun += 1;
    this.#answerConfirm?.(false);
    this.answer = null;
  }

  /**
   * Hand the task of the dialog to ai-desktop: the hub reads the file and sends it. Says the job (or why it did not go)
   * and keeps the mode as the next default.
   */
  async handToAgent(mode: 'prefill' | 'run', kind: AgentKind, dashboard = false, tab: AgentTab | null = null): Promise<void> {
    const id = this.agentFor;
    if (id === null || this.agentSending || !this.aiFeatures) {
      tab?.close();
      return;
    }
    this.agentMode = mode;
    safe(() => this.env.prefs.setItem('tasks-desktop.agent-mode', mode));
    this.agentDashboard = dashboard;
    safe(() => this.env.prefs.setItem('tasks-desktop.agent-dashboard', dashboard ? 'on' : 'off'));
    this.agentSending = true;
    try {
      const job = await this.env.hub.handToAgent(id, mode, kind);
      this.agentFor = null;
      // The tab opened at the click goes to the dashboard of ai-desktop at this job (the port only, never a secret).
      if (tab) {
        if (Number.isInteger(job.port) && job.port > 0 && job.port < 65536) {
          tab.go(agentDashboardUrl(job.port, job.job_id, await this.env.hub.agentTicket()));
        } else {
          tab.close();
        }
      }
            if (kind === 'handoff' && mode === 'run' && job.status !== 'prefilled') {
        void this.watchHandoff(id, job.job_id);
      }
      const key = job.status === 'needs_confirmation' ? 'agent.sent_confirm' : mode === 'run' && job.status === 'running' ? 'agent.sent_run' : 'agent.sent';
      this.say('ok', key, { job: job.job_id });
    } catch (error) {
      tab?.close();
      const why = error instanceof ApiError ? error.message : String(error);
      this.say('error', 'agent.failed', { why });
    } finally {
      this.agentSending = false;
    }
  }

  /**
   * The values a draft of "Suggest fields" may use: the areas of the vault, the kinds and categories of the form, the
   * tags of the tasks and the ids of the plans.
   */
  draftChoices(): DraftChoices {
    const tags = new Set<string>();
    for (const task of this.tasks) for (const tag of task.tags ?? []) tags.add(tag);
    return draftChoices({
      areas: [...this.allAreaNames],
      kinds: [...this.ranges.kinds],
      tags: [...tags],
      categories: [...this.ranges.categories],
      plans: (this.snapshot?.plans ?? []).map((p) => p.id),
    });
  }

  /**
   * "Suggest fields": ask ai-desktop for the fields of a new task from `text` (only where the AI functions are offered).
   * `confirm` is asked before the text goes to a model that does not run on this machine; `wanted` false (the form was
   * closed) stops the asking. Nothing is created.
   */
  async suggestFields(text: string, confirm: () => Promise<boolean>, wanted: () => boolean = () => true): Promise<DraftOutcome> {
    if (!this.aiFeatures) return { kind: 'failed', why: 'the AI functions are off' };
    try {
      return await runDraft(this.env.hub, text, this.draftChoices(), { confirm, wanted });
    } catch (error) {
      return { kind: 'failed', why: error instanceof ApiError ? error.message : String(error) };
    }
  }

  /** The dialog "Paste an intent" is open. */
  intentOpen = $state(false);

  /** Open "Paste an intent": only where something could come of it (the list is there). */
  openIntent(): void {
    if (this.phase !== 'ready') return;
    this.intentOpen = true;
  }

  closeIntent(): void {
    this.intentOpen = false;
  }

  /** The address asked for "Paste an intent" (`tasks-desktop open --intent`), waiting for the list. */
  #intentRoute = false;

  /** The address asks for "Paste an intent": the dialog opens now, or as soon as the list is read. */
  openIntentRoute(): void {
    this.#intentRoute = true;
    if (this.phase === 'ready') this.takeIntentRoute();
  }

  private takeIntentRoute(): void {
    if (!this.#intentRoute) return;
    this.#intentRoute = false;
    this.openIntent();
  }

  /**
   * Take an intent another app handed over (`wkd-intent/1`), as the text that was pasted or read from a file. The
   * text is untrusted: its size and that it is one JSON object are looked at here, everything else is the engine's
   * check, asked without a yes. Nothing is written: a finding opens the new-task form filled in (a task is made by
   * *Create*), `tasks.show` shows the task, and a finding a task holds already is told with that task.
   */
  async takeIntent(text: string): Promise<IntentOutcome> {
    const read = readIntent(text);
    if ('problem' in read) return { kind: 'refused', problem: read.problem };
    let answer: Awaited<ReturnType<typeof this.env.hub.intent>>;
    try {
      answer = await this.env.hub.intent(text);
    } catch (error) {
      return { kind: 'refused', why: error instanceof ApiError ? error.message : String(error) };
    }
    if (answer.outcome === 'shown' && answer.id !== undefined) {
      this.openIntentTask(answer.id);
      return { kind: 'shown', id: answer.id };
    }
    if (answer.outcome === 'not_found') return { kind: 'not_found', id: answer.id ?? '' };
    if (answer.outcome === 'exists' && answer.id !== undefined) return { kind: 'exists', id: answer.id };
    if (answer.outcome !== 'would_create') return { kind: 'refused', why: answer.outcome };
    // Nothing could be created in a vault that is read only: said here, not after the form was filled in.
    if (this.readOnly) return { kind: 'refused', why: this.readOnlyWhy.refused };
    const fill = fillOfFinding(read.doc, this.lang);
    this.closeIntent();
    const { title, area, ...rest } = fill;
    this.openCapture(title, area !== undefined && this.allAreaNames.includes(area) ? area : undefined, rest);
    return { kind: 'form' };
  }

  /** The task an intent names (or the one that holds its finding already): shown over the view. */
  openIntentTask(id: string): void {
    this.closeIntent();
    this.peek(id);
  }

  /** The plan the dialog "Split into tasks" is open for; null: closed. */
  splitFor = $state<string | null>(null);

  /** Open "Split into tasks" for the plan `id`: only where the AI functions are offered and the vault can be written. */
  openSplit(id: string): void {
    if (!this.aiFeatures || this.readOnly) return;
    this.splitFor = id;
  }

  closeSplit(): void {
    this.splitFor = null;
  }

  /**
   * Ask ai-desktop for the drafts of the plan `id`; `confirm` before a private area goes to a model that is not local,
   * `wanted` false (the dialog was closed) stops the asking.
   */
  async askSplit(id: string, confirm: () => Promise<boolean>, wanted: () => boolean = () => true): Promise<SplitOutcome> {
    if (!this.aiFeatures) return { kind: 'failed', why: 'the AI functions are off' };
    try {
      return await runSplit(this.env.hub, id, { confirm, wanted });
    } catch (error) {
      return { kind: 'failed', why: error instanceof ApiError ? error.message : String(error) };
    }
  }

  /**
   * Create the ticked drafts of a split in the plan `plan` through the engine (`new`, then `set blocked_by`), one at a
   * time, so that a draft the engine refuses refuses only itself. With `addPhases` the new phases go into the plan's
   * `phase_order` first; without it (or when that is refused) the drafts of those phases are refused.
   */
  async createSplit(
    plan: string,
    split: Split,
    ticked: readonly number[],
    job: string,
    newPhases: readonly string[],
    addPhases: boolean,
  ): Promise<DraftResult[]> {
    let phasesOk = newPhases.length === 0;
    if (newPhases.length > 0 && addPhases) {
      const order = (this.snapshot?.plans ?? []).find((p) => p.id === plan)?.phase_order ?? [];
      phasesOk = await this.setPlanFile('plan', plan, { phase_order: [...order, ...newPhases.filter((p) => !order.includes(p))] });
    }
    const quiet = { undoable: false, onAnswer: () => true };
    const results = await createDrafts(
      {
        create: async (area, title, fields, body) => {
          const result = await this.write([{ op: 'new', area, title, fields, body }], quiet);
          const entry = result?.results[0];
          if (entry?.ok && entry.id) return { id: entry.id };
          return { error: entry?.error?.message ?? entry?.error?.code ?? 'not written' };
        },
        setBlockedBy: async (id, ids) => {
          const result = await this.write([{ op: 'set', id, patch: { blocked_by: ids } }], quiet);
          const entry = result?.results[0];
          return entry?.ok ? null : (entry?.error?.message ?? entry?.error?.code ?? 'not written');
        },
      },
      split,
      ticked,
      { plan, job, lang: this.lang, newPhases, phasesOk },
    );
    const made = results.filter((r) => 'id' in r).length;
    this.say(made === results.length ? 'ok' : 'error', 'split.summary', { made, n: results.length });
    return results;
  }

  /**
   * A read that fails (a hub that is restarting) keeps what was known: the switch does not come and go with it. While
   * nothing is known yet (the read at the start failed: a refused request, a network fault of the machine) it is asked
   * again a few times, a little later each time; otherwise the AI functions would stay away until the window next gets
   * the focus.
   */
  private async readAiDesktop(attempt = 0): Promise<void> {
    clearTimeout(this.#aiDesktopRetry);
    // A retry of a second read that failed at the same time keeps no handle `stop()` could clear: it ends here.
    if (attempt > 0 && this.stopped) return;
    const found = await this.env.hub.aiDesktop();
    if (found !== null) {
      this.aiDesktop = found;
      return;
    }
    if (this.aiDesktop !== null || attempt >= AI_DESKTOP_RETRIES || this.stopped || this.env.mode === 'web') return;
    this.#aiDesktopRetry = setTimeout(() => void this.readAiDesktop(attempt + 1), AI_DESKTOP_RETRY_MS * 2 ** attempt);
  }
  #aiDesktopRetry: ReturnType<typeof setTimeout> | undefined;

  setShortAreas(on: boolean): void {
    this.shortAreas = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.short-areas', on ? 'on' : 'off'));
  }

  setBriefShown(on: boolean): void {
    this.briefShown = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.brief', on ? 'on' : 'off'));
    // A hub that cuts phones by class (a server) keeps nothing of this.
    this.env.hub.phoneBrief(on).catch(() => undefined);
  }

  setBriefRange(range: BriefRange): void {
    this.briefRange = range;
    safe(() => this.env.prefs.setItem('tasks-desktop.brief-range', serializeRange(range)));
  }

  setAreaCounts(on: boolean): void {
    this.areaCountsShown = on;
    safe(() => this.env.prefs.setItem('tasks-desktop.area-counts', on ? 'on' : 'off'));
  }

  /** For each area how many tasks the filter would keep with that area as its only one (the choice of the areas). */
  get areaCounts(): Map<string, number> {
    // with the name of this browser for the claim filter (the areas are set per area below, so no group is expanded)
    const counts = areaCounts(this.tasks, { ...this.filter, claimant: this.claimName }, this.areaNames, this.today, this.crossIndex, this.quickWinSet, this.projectOf);
    // a group counts what it would keep as the only choice: its members' tasks
    for (const group of this.areaGroups) {
      if (counts.has(group.name)) continue;
      const only = this.matchFilter({ ...this.filter, areas: [group.name] });
      counts.set(group.name, applyFilter(this.tasks, only, this.today, this.crossIndex, this.quickWinSet, this.projectOf).length);
    }
    return counts;
  }

  /** The field and the order of the statistics, remembered. */
  setStats(dim: StatDim, sort: StatSort): void {
    this.statsDim = dim;
    this.statsSort = sort;
    safe(() => this.env.prefs.setItem('tasks-desktop.stats', JSON.stringify({ dim, sort })));
  }

  /** The tiles the statistics show, remembered. */
  setStatsTiles(prefs: TilePrefs): void {
    this.statsTiles = prefs;
    safe(() => this.env.prefs.setItem('tasks-desktop.stats-tiles', JSON.stringify(prefs)));
  }

  /** The filter bar of the statistics folded or unfolded, remembered. */
  setStatsFilterOpen(open: boolean): void {
    this.statsFilterOpen = open;
    safe(() => this.env.prefs.setItem('tasks-desktop.stats-filter', open ? 'open' : 'closed'));
  }

  /** Is the filter bar of the view unfolded? The statistics open it unless the person folded it, the others fold it. */
  filterOpen(view: FilterView | 'stats'): boolean {
    return view === 'stats' ? this.statsFilterOpen : this.filterOpenViews.includes(view);
  }

  /** The filter bar of a view folded or unfolded, remembered per view. */
  setFilterOpen(view: FilterView | 'stats', open: boolean): void {
    if (view === 'stats') {
      this.setStatsFilterOpen(open);
      return;
    }
    this.filterOpenViews = open ? [...new Set([...this.filterOpenViews, view])] : this.filterOpenViews.filter((v) => v !== view);
    safe(() => this.env.prefs.setItem('tasks-desktop.filter-open', JSON.stringify(this.filterOpenViews)));
  }

  /** A card of the statistics folded or unfolded, remembered. */
  setStatsCardOpen(card: StatsCard, open: boolean): void {
    this.statsFolded = withCardFolded(this.statsFolded, card, !open);
    safe(() => this.env.prefs.setItem('tasks-desktop.stats-folds', JSON.stringify(this.statsFolded)));
  }

  /**
   * The address named a card of the statistics alone (a window it was opened in): the page shows that card, with the
   * field and the order it was opened with. They are not remembered: the window of the card shows what it was told.
   */
  openCardRoute(route: CardRoute): void {
    this.view = 'stats';
    this.statsCard = route.card;
    if (route.dim !== undefined) this.statsDim = route.dim;
    if (route.sort !== undefined) this.statsSort = route.sort;
  }

  /** A window of one card shows the whole statistics; the address becomes the view's again. */
  showAllStats(): void {
    this.statsCard = null;
  }

  /** Open a card of the statistics alone in a new window, with the filter, the field and the order of now. */
  openCardApart(card: StatsCard): void {
    const route = cardRoute(card, this.statsDim, this.statsSort, filterText(this.filter));
    if (!(this.env.openWindow?.(route) ?? false)) this.say('error', 'peek.detach_failed');
  }

  /**
   * May this area leave the app in an export (its name, its tasks)? Its class decides, or the person's answer for this one
   * export (`released`, from `askLeaving`). What the browser keeps never asks this (`mayRememberArea`).
   */
  areaMayLeave(area: string | undefined, released: ReadonlySet<string> = NO_AREAS): boolean {
    return (area !== undefined && released.has(area)) || this.mayRememberArea(area);
  }

  /** Save the text of an export of a card as a file, or copy it; told either way. */
  async putCardText(name: string, text: string, type: string, how: 'save' | 'copy', as: CopyFormat = 'raw'): Promise<void> {
    // a card copies only its Markdown (the button names it), saved files are its CSV, Markdown or SVG
    const { ok, textOnly } = how === 'save' ? { ok: this.env.out.save(name, text, type), textOnly: false } : await this.copyExport(text, 'markdown', as);
    if (ok && textOnly) this.tell('ok', 'copyas.text_only');
    else if (ok) this.say('ok', how === 'save' ? 'stats.card.saved' : 'stats.card.copied');
    else this.say('error', how === 'save' ? 'stats.card.save_failed' : 'stats.card.copy_failed');
  }

  /** The separator of a CSV for the spreadsheet of this browser's locale. */
  get csvSeparator(): ',' | ';' {
    return csvSeparatorFor(this.env.preferredLanguages[0]);
  }

  /** The page for the printer of a card could not be made. */
  sayPrintFailed(): void {
    this.say('error', 'print.failed');
  }

  /** The period and the pause of the section "Period and sessions", remembered in this browser. */
  setStatsActivity(prefs: ActivityPrefs): void {
    this.statsActivity = prefs;
    safe(() => this.env.prefs.setItem('tasks-desktop.stats-activity', JSON.stringify(prefs)));
  }

  /**
   * The section "Period and sessions" of the statistics with the period of the tile Today: the same kind of period,
   * turned to the same days. A view that draws the section brings it into view, any other opens the statistics.
   */
  openActivity(period: Period): void {
    if (!this.can('activity')) return;
    const { mode, from, to } = period;
    this.setStatsActivity({
      ...this.statsActivity,
      mode,
      ...(mode === 'custom' && from !== undefined && to !== undefined ? { from, to } : {}),
    });
    this.statsActivityAnchor = mode === 'custom' || holdsDay(period, this.today) ? null : period.anchor;
    this.activityShown += 1;
    const drawn = this.statsCard === null ? cardsOf(this.view).includes('activity') : this.statsCard === 'activity';
    if (!drawn) this.setView('stats');
  }

  /** The figure and the period of the history, remembered. */
  setStatsHistory(prefs: HistoryPrefs): void {
    this.statsHistory = prefs;
    safe(() => this.env.prefs.setItem('tasks-desktop.stats-history', JSON.stringify(prefs)));
  }

  /** Created and finished per day or week of a window (capability `activity`; the engine counts, the page plays it). */
  activity(query: ActivityQuery, signal?: AbortSignal): Promise<Activity> {
    return this.env.hub.activity(query, signal);
  }

  /** The figures of the overview over time (the engine keeps the series; the page only draws it). */
  history(
    query: { area?: string; since?: string; until?: string; resolution?: 'day' | 'week' },
    signal?: AbortSignal,
  ): Promise<History> {
    return this.env.hub.history(query, signal);
  }

  /**
   * The history of one figure, from a number: a view that draws the card of the history (the overview) brings it into
   * view, any other opens the view History of the statistics. The filter stays as it is (the history is of the areas
   * it names), and the way back from a view outside the statistics knows the view and how far it was scrolled.
   */
  openHistory(metric: HistoryMetric, scroll = 0): void {
    if (!this.can('history')) return;
    this.setStatsHistory({ ...this.statsHistory, metric });
    // From a number of the statistics itself the history is a view of the same family: no way back to name, the one
    // there was (from Today) stays.
    if (!isStatsView(this.view)) this.historyFrom = { view: this.view, scroll };
    this.historyShown += 1;
    // A window of one card other than the history shows the whole statistics again (the overview, scrolled to it).
    const drawn = this.statsCard === null ? cardsOf(this.view).includes('history') : this.statsCard === 'history';
    if (!drawn) this.setView(this.statsCard === null ? 'statshistory' : 'stats');
  }

  /** Back to where the history was opened from, scrolled as it was. */
  backFromHistory(): void {
    const from = this.historyFrom;
    if (!from) return;
    if (from.view === 'today') this.todayScroll = from.scroll;
    this.setView(from.view);
  }

  /**
   * Have the engine write down the figures of today (the first row starts the series of a vault that has none).
   * True when it did; a refusal is said like any other write that failed.
   */
  async recordHistory(): Promise<boolean> {
    // `write` drops a request while another one is on its way: say so, the button would seem to do nothing
    if (this.saving) {
      this.say('error', 'write.busy');
      return false;
    }
    let done = false;
    await this.write([{ op: 'history_record' } as unknown as Op], {
      undoable: false,
      onAnswer: (result) => {
        done = result.results.every((r) => r.ok);
        if (done) this.say('ok', 'stats.history.recorded');
        return done;
      },
    });
    return done;
  }

  /** The state of the vault whose figures were last handed to the engine to write down (`keepHistory`). */
  private historyKeptRev: string | null = null;

  /**
   * Keep a history that exists going: have the engine write down the figures of today, once per state of the vault
   * (it writes a row only for an area whose figures changed, and at most one per day). Quiet: no toast, not a
   * write of the person, and a failure only means the line ends a day earlier. The number of rows written.
   */
  async keepHistory(): Promise<number> {
    const rev = this.snapshot?.rev ?? null;
    if (this.readOnly || this.phase !== 'ready' || rev === null || rev === this.historyKeptRev || !this.can('history')) return 0;
    this.historyKeptRev = rev;
    try {
      const result = await this.env.hub.ops({ client_op_id: this.opId(), ops: [{ op: 'history_record' } as unknown as Op] });
      const rows = (result.results[0] as { rows?: number } | undefined)?.rows;
      return typeof rows === 'number' ? rows : 0;
    } catch {
      return 0;
    }
  }

  /** The engine's estimate of some open tasks (the statistics ask it for the tasks the filter keeps). */
  estimateOf(ids: string[], signal: AbortSignal): Promise<Estimate> {
    return this.env.hub.estimate({ ids }, signal);
  }

  /** Wakes the wait of a run poll that stands in a hidden tab (`tabShown`, `focused`). */
  #wakeRun: (() => void) | null = null;

  /**
   * The pause before the next look at a run that is followed (a test sheet takes minutes, the check of all vaults
   * seconds): a look each second while the tab is shown, because the person watches the run and no event stream of the
   * hub names its end. A hidden tab asks nothing: it waits (a long sleep, cut short by `tabShown` or `focused`) and then
   * looks once, so that the state is right the moment the person is back.
   */
  private async runBeat(): Promise<void> {
    await this.env.sleep(RUN_POLL_MS);
    while (this.env.visible && !this.env.visible() && !this.stopped) {
      await new Promise<void>((resolve) => {
        const wake = (): void => {
          if (this.#wakeRun === wake) this.#wakeRun = null;
          resolve();
        };
        this.#wakeRun = wake;
        void this.env.sleep(RUN_HIDDEN_MS).then(wake);
      });
    }
  }

  /** The tab is shown again (`visibilitychange`): a run that is followed looks at once. */
  tabShown(): void {
    this.#wakeRun?.();
  }

  /** Run the test sheets of `id` and follow the run: a sheet takes minutes. The watcher brings the new block of the task. */
  async runSheets(id: string): Promise<void> {
    try {
      this.sheetRun = await this.env.hub.startSheetRun(id);
      while (this.sheetRun.state === 'running') {
        await this.runBeat();
        this.sheetRun = await this.env.hub.sheetRun();
      }
      if (this.sheetRun.id === id) this.focused();
    } catch {
      this.say('error', 'abnahme.run_failed');
    }
  }

  /** Start the check over all vaults and follow it while it runs: a look each second. */
  async runCheckAll(): Promise<void> {
    try {
      this.checkAll = await this.env.hub.startCheckAll();
      while (this.checkAll.state === 'running') {
        await this.runBeat();
        this.checkAll = await this.env.hub.checkAll();
      }
    } catch {
      this.say('error', 'vaults.check_failed');
    }
  }

  /** Read the other vaults and their areas once for the vaults known now (an entry of a list is opened). */
  async loadPromoteTargets(): Promise<void> {
    const list = this.vaultList;
    const key = JSON.stringify([list?.active ?? '', ...(list?.vaults.map((v) => v.name) ?? [])]);
    if (this.#promoteTargetsOf === key) return;
    this.#promoteTargetsOf = key;
    const read = ++this.#promoteTargetsRead;
    let doc: PromoteTargets | null;
    try {
      doc = await this.env.hub.promoteTargets();
    } catch {
      // not read: the next entry opened asks again (an older read of the same vaults keeps what it showed)
      if (read === this.#promoteTargetsRead) this.#promoteTargetsOf = undefined;
      return;
    }
    if (read !== this.#promoteTargetsRead) return;
    this.promoteTargets = doc;
  }

  /**
   * From the click on "Allow access" of another folder in the choice (web variant): the browser is asked for it, inside
   * the click, then the other folders are read again (the areas of this one come in). False: the browser gave no access
   * (the choice says so, in the words of the tab Lists).
   */
  async allowPromoteTarget(name: string): Promise<boolean> {
    let access: Awaited<ReturnType<Hub['promoteAllow']>>;
    try {
      access = await this.env.hub.promoteAllow(name);
    } catch {
      access = 'denied';
    }
    if (access !== 'granted') return false;
    this.#promoteTargetsOf = undefined;
    await this.loadPromoteTargets();
    return true;
  }

  /**
   * Make the entry `id` (version `etag`) a task of `area` in the other vault `vault`. Like `write`, nothing is sent while
   * the page reads only or another write is on its way (null then); a refusal comes back as its `ApiError`. The list is
   * read again afterwards whatever came of it: the entry may have changed from the step that failed on.
   */
  async promoteAcross(id: string, etag: string, vault: string, area: string): Promise<PromoteAcross | ApiError | null> {
    if (this.readOnly) {
      this.#sayReadOnly();
      return null;
    }
    if (this.saving || this.phase !== 'ready') return null;
    this.saving = true;
    try {
      return await this.env.hub.promoteAcross({ id, if_match: etag, vault, area });
    } catch (error) {
      return error instanceof ApiError ? error : new ApiError(0, 'offline', String(error));
    } finally {
      this.saving = false;
      this.writes += 1;
      await this.refresh();
    }
  }

  /** When the start at login was read last (`env.now()`); a window that gets the focus again soon after does not read it. */
  #autostartReadAt = Number.NEGATIVE_INFINITY;

  private async readAutostart(): Promise<void> {
    this.#autostartReadAt = this.env.now();
    try {
      this.autostart = await this.env.hub.autostart();
    } catch {
      this.autostart = null;
    }
  }

  /** The switch of the Options menu: says what came of it, and shows what the system says afterwards. */
  async toggleAutostart(): Promise<void> {
    if (this.autostart === null) return;
    const wanted = !this.autostart;
    try {
      const now = await this.env.hub.setAutostart(wanted);
      this.autostart = now;
      if (now === wanted) this.say('ok', wanted ? 'autostart.on' : 'autostart.off');
      else this.say('error', 'autostart.failed');
    } catch {
      this.say('error', 'autostart.failed');
    }
  }

  private async readEngineVars(): Promise<void> {
    this.engineVars = await this.env.hub.engineVars();
  }

  /** Read the folders and the viewer of the reading places again. False: the read failed, and what was known stays. */
  async readReading(): Promise<boolean> {
    try {
      this.reading = await this.env.hub.reading();
      return true;
    } catch {
      return false;
    }
  }

  /** Keep the folders and the viewer (Options, "Reading places"). Null when it is done (told), else what the hub said. */
  async saveReading(folders: string[], viewer: Viewer): Promise<string | null> {
    try {
      this.reading = await this.env.hub.setReading(folders, viewer);
      this.say('ok', 'reading.saved');
      return null;
    } catch (error) {
      if (error instanceof FolderRefused) return translate(this.lang, 'reading.bad_folder', { folder: error.folder });
      return error instanceof Error && error.message !== '' ? error.message : translate(this.lang, 'reading.failed');
    }
  }

  /** The links the hub is opening right now. */
  readonly #openingLinks = new Set<string>();

  /**
   * Open the PDF a link of a learning point names, in the viewer the person chose, and say where to read. A link that is
   * being opened is not asked for again: every request starts a viewer.
   */
  async openReadingPlace(place: LinkPlace): Promise<void> {
    const key = JSON.stringify([place.kind, place.id, place.point, place.link]);
    if (this.#openingLinks.has(key)) return;
    this.#openingLinks.add(key);
    try {
      await this.#askForReadingPlace(place);
    } finally {
      this.#openingLinks.delete(key);
    }
  }

  async #askForReadingPlace(place: LinkPlace): Promise<void> {
    // Without a folder the hub refuses every link: say so instead of asking. The page may have been loaded before a
    // folder was entered in another tab, so the settings are read again first.
    if (this.reading?.folders.length === 0) {
      if (!(await this.readReading())) return this.say('error', 'reading.not_read');
      if (!this.reading?.folders.length) return this.say('error', 'reading.no_folder');
    }
    try {
      const { instead, page, at_page } = await this.env.hub.openLink(place);
      // A viewer that is not told the page leaves turning to it to the person.
      const turn = page !== null && !at_page;
      const params: Record<string, number> = page === null ? {} : { page };
      if (instead) this.say('ok', turn ? 'reading.instead_page' : 'reading.instead', params);
      else this.say('ok', turn ? 'reading.opened_page' : 'reading.opened', params);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      if (code === 'no_reading_folder') this.say('error', 'reading.no_folder');
      else if (code === 'link_changed') this.say('error', 'reading.changed');
      else this.say('error', 'reading.not_opened');
    }
  }

  /** Read the mail account of the hub again (the dialog does when it opens). */
  async readMailAccount(): Promise<void> {
    this.mailAccount = await this.env.hub.mailAccount();
  }

  /**
   * Keep the mail account and, when `password` is not empty, store it in the keyring of the hub (Options, "Mail
   * account"). Null when it is done (told), else what the hub said, for the dialog to show. The password is never kept
   * by the page.
   */
  async saveMailAccount(account: AccountSettings, password: string): Promise<string | null> {
    try {
      this.mailAccount = await this.env.hub.setMailAccount(account);
      if (password !== '') this.mailAccount = await this.env.hub.setMailPassword(password);
      this.say('ok', 'mail_account.saved');
      return null;
    } catch (error) {
      return error instanceof Error && error.message !== '' ? error.message : translate(this.lang, 'mail_account.failed');
    }
  }

  /** Delete the password (`password`) or the whole account (`account`) of the hub; as `saveMailAccount`. */
  async removeMailAccount(what: 'password' | 'account'): Promise<string | null> {
    try {
      this.mailAccount =
        what === 'password' ? await this.env.hub.setMailPassword(null) : await this.env.hub.setMailAccount(null);
      this.say('ok', what === 'password' ? 'mail_account.password_removed' : 'mail_account.removed');
      return null;
    } catch (error) {
      return error instanceof Error && error.message !== '' ? error.message : translate(this.lang, 'mail_account.failed');
    }
  }

  /**
   * Keep `names` as the variables the engine gets and let the hub start it anew with them (Options, "Engine
   * variables"). Null when it is done (told), else what the hub said, for the dialog to show.
   */
  async saveEngineVars(names: string[]): Promise<string | null> {
    try {
      this.engineVars = await this.env.hub.setEngineVars(names);
      this.say('ok', 'engine_vars.saved');
      return null;
    } catch (error) {
      return error instanceof Error && error.message !== '' ? error.message : translate(this.lang, 'engine_vars.failed');
    }
  }

  /** Read the state of the hub's engine again (the tab Hub shows it when it opens). */
  async readHubControl(): Promise<void> {
    try {
      this.hubControl = await this.env.hub.hubControl();
    } catch {
      this.hubControl = null;
    }
  }

  /** Whether the hub offers to start its engine anew. */
  get canRestartEngine(): boolean {
    return this.hubControl?.actions.includes(RESTART_ENGINE) === true;
  }

  /**
   * "Restart engine" of the tab Hub: the hub starts the engine of the vault that is read anew (nothing is written); the
   * old one answers until the new one is there, and stays when it does not start. Says what came of it.
   */
  async restartEngine(): Promise<void> {
    if (this.restartingEngine || !this.canRestartEngine) return;
    this.restartingEngine = true;
    try {
      this.hubControl = await this.env.hub.restartEngine();
      this.say('ok', 'hub.restarted');
    } catch (error) {
      const why = error instanceof Error && error.message !== '' ? error.message : '';
      this.say('error', why === '' ? 'hub.restart_failed' : 'hub.restart_refused', { why });
      await this.readHubControl();
    } finally {
      this.restartingEngine = false;
    }
  }

  /** The marker file of the vault (`tasks-vault.json`) as the engine last told of it; null: it did not tell. */
  marker = $state.raw<VaultMarker | null>(null);
  /** The hub is asked to read the vault again (the page of a refused marker file). */
  readingAgain = $state(false);
  /** What came of it when the vault is not read yet: the file is still refused, or the engine did not start. */
  markerAgain = $state<'refused' | 'failed' | null>(null);

  /** Ask for the marker file as it is now. A hub that does not answer leaves what was known. */
  async readMarker(): Promise<void> {
    try {
      this.marker = (await this.env.hub.about()).marker;
    } catch {
      // the page shows what it knows
    }
  }

  /** "Read the vault again" after a refused marker file was repaired: the hub starts its engine anew, nothing is written. */
  async readVaultAgain(): Promise<void> {
    if (this.readingAgain) return;
    this.readingAgain = true;
    this.markerAgain = null;
    try {
      const { engine } = await this.env.hub.restartEngine();
      if (engine.ready) (this.env.reload ?? (() => undefined))();
      else {
        await this.readMarker();
        this.markerAgain = 'refused';
      }
    } catch {
      this.markerAgain = 'failed';
    } finally {
      this.readingAgain = false;
    }
  }

  private async readKeepRunning(): Promise<void> {
    try {
      this.keepRunning = await this.env.hub.keepRunning();
    } catch {
      this.keepRunning = null;
    }
  }

  /** The switch "Keep running in the background" of the Options menu: says what came of it, shows what the settings say. */
  async toggleKeepRunning(): Promise<void> {
    if (this.keepRunning === null) return;
    const wanted = !this.keepRunning;
    try {
      const now = await this.env.hub.setKeepRunning(wanted);
      this.keepRunning = now;
      if (now === wanted) this.say('ok', wanted ? 'keep_running.on' : 'keep_running.off');
      else this.say('error', 'keep_running.failed');
    } catch {
      this.say('error', 'keep_running.failed');
    }
  }

  /** The one area the finished tasks open with, from a number of the statistics: taken once by the view. */
  finishedStartArea: string | undefined = undefined;
  takeFinishedStartArea(): string | undefined {
    const area = this.finishedStartArea;
    this.finishedStartArea = undefined;
    return area;
  }

  /** The finished tasks open with the filter "CI open or red" (from the overview): taken once by the view. */
  finishedStartCi = false;
  takeFinishedStartCi(): boolean {
    const ci = this.finishedStartCi;
    this.finishedStartCi = false;
    return ci;
  }

  /** The open tasks `filter` keeps, found the way the list finds its filter. */
  tasksKeptBy(filter: Filter): TaskEntry[] {
    return applyFilter(this.tasks, this.matchFilter(filter), this.today, this.crossIndex, this.quickWinSet, this.projectOf);
  }

  /** A click on the legend of the statistics: the filter changes, the view stays. */
  narrowStats(filter: Filter): void {
    this.filter = filter;
  }

  /** What a number of the statistics counts, in the list: `filter` is the one that is on, narrowed by the click. */
  openStatsInList(filter: Filter): void {
    this.filter = filter;
    this.setView('list');
  }

  /** The tasks of one area in the list, without other filters (a click on a repo tile). */
  openAreaInList(area: string): void {
    this.filter = { ...freshFilter(), areas: [area] };
    this.setView('list');
  }

  /** The list of the parked tasks that wait for `key` (`null`: the ones parked without a reason), without other filters. */
  openParkedInList(key: string | null): void {
    this.filter = { ...freshFilter(), fields: { waits_for: [key ?? NO_VALUE] } };
    this.setView('list');
  }

  /** Take every chosen area, status and actor and the search words away. */
  resetFilter(): void {
    this.filter = freshFilter();
    // The text search belongs to the words that are gone.
    this.scheduleTextSearch('', 0);
  }

  /**
   * Show a task in the list with its detail: a filter that hides it is taken
   * away first, or the detail would stand without its row.
   */
  reveal(id: string): void {
    if (this.tasks.some((t) => t.id === id) && !this.shown.some((t) => t.id === id)) {
      this.resetFilter();
    }
    this.select(id);
    this.setView('list');
    // The list has no detail of its own: the task opens beside it (or in the float over it), its row chosen.
    this.peeking = true;
    this.peeks += 1;
  }

  /** A task is looked at from the view the person is in (the list, the overview, the plan): beside it, or in a float over it. */
  peeking = $state(false);

  /**
   * The float of a task is open. It is modal: what is outside it cannot be reached, so the toast with its Undo is
   * drawn inside it while it is (TaskDialog), and at its usual place otherwise (App).
   */
  get taskFloatOpen(): boolean {
    return this.taskPlace === 'float' && this.phase === 'ready' && this.peeking && this.selectedId !== null;
  }

  /** The same docked at the right: the view beside it stays usable, and its selection is what the panel shows. */
  get taskDocked(): boolean {
    return this.taskPlace === 'docked' && this.peeking && this.selectedId !== null;
  }
  /** Where a task opened from a view is shown (detailPlace.ts). */
  taskPlace = $state<TaskPlace>('docked');
  /** Counts what opened a task: opened again while its panel is shut, it is shown again. */
  peeks = $state(0);
  /** The sections of the detail that are folded, for every task. */
  detailFolded = $state.raw<readonly DetailSectionId[]>([]);
  #texts: (() => DetailTexts | null) | null = null;
  readonly #keptTexts = new Map<string, DetailTexts>();

  /** Dock the open task, or let it float. What is typed into it and not written yet goes along. */
  setTaskPlace(place: TaskPlace): void {
    if (place === this.taskPlace) return;
    const texts = this.peeking ? (this.#texts?.() ?? null) : null;
    // Read here: the detail that goes now does not keep them a second time.
    this.#texts = null;
    if (texts !== null) this.#keptTexts.set(texts.id, texts);
    this.taskPlace = place;
    if (this.peeking) this.peeks += 1;
    safe(() => this.env.prefs.setItem('tasks-desktop.task-place', place));
  }
  /**
   * The detail says how the typed texts of its task are read; what is returned ends that (another task is shown, or
   * none): the texts are kept until the task is shown again. They stay in the memory of this page.
   */
  offerDetailTexts(read: () => DetailTexts | null): () => void {
    this.#texts = read;
    return () => {
      if (this.#texts !== read) return;
      this.#texts = null;
      const texts = read();
      if (texts !== null && isTyped(texts)) this.#keptTexts.set(texts.id, texts);
    };
  }
  /** The texts kept for task `id`, once. */
  takeDetailTexts(id: string | undefined): DetailTexts | null {
    if (id === undefined) return null;
    const texts = this.#keptTexts.get(id) ?? null;
    this.#keptTexts.delete(id);
    return texts;
  }
  /** A text of task `id` is written: it is not kept any longer (another task was chosen while it was on its way). */
  dropDetailText(id: string, field: keyof Omit<DetailTexts, 'id'>): void {
    const texts = this.#keptTexts.get(id);
    if (texts === undefined) return;
    const left: DetailTexts = field === 'edit' ? { ...texts, edit: null } : { ...texts, [field]: '' };
    if (isTyped(left)) this.#keptTexts.set(id, left);
    else this.#keptTexts.delete(id);
  }

  /** The entry read in Look up ('': the first of the list). */
  lookupChoice = $state('');
  /** The page shows the document of its view alone: a window of its own (route.ts, `documentRoute`). */
  docAlone = $state(false);
  /** The document of the view is in its float (views/ListContent.svelte): modal, so a toast is drawn in it. */
  docFloats = $state(false);

  /** Open a document alone in a window of its own; a browser that refuses the window is told. */
  openDocumentApart(route: string): void {
    if (!(this.env.openWindow?.(route) ?? false)) this.say('error', 'peek.detach_failed');
  }

  /** The views whose list beside the content is folded away (views/ListContent.svelte), in this browser. */
  listsFolded = $state.raw<readonly View[]>([]);

  foldList(view: View, folded: boolean): void {
    this.listsFolded = folded ? [...new Set([...this.listsFolded, view])] : this.listsFolded.filter((v) => v !== view);
    safe(() => this.env.prefs.setItem(LIST_FOLDS_KEY, this.listsFolded.join(',')));
  }

  foldDetail(id: DetailSectionId, folded: boolean): void {
    this.detailFolded = DETAIL_SECTIONS.filter((x) => (x === id ? folded : this.detailFolded.includes(x)));
    safe(() => this.env.prefs.setItem('tasks-desktop.detail-folds', this.detailFolded.join(',')));
  }

  /**
   * The page is a window of one task (detached from the float of another window, route.ts): it shows that task's
   * detail alone, until a view is chosen.
   */
  solo = $state(false);
  /** The open task fills the page in place of its view, beside the tabs: a pinned task (areaPins.svelte.ts). */
  full = $state(false);

  /** Show the task `id` in the whole page, in the area the person is in. */
  openTaskFull(id: string): void {
    this.peeking = false;
    this.solo = false;
    this.select(id);
    this.full = true;
  }

  #newPins(): AreaPins {
    return new AreaPins(
      this.env.prefs,
      // The classes come after the list: a tab pinned before them waits for them (`settle`).
      (id) => (this.hubAreas.length === 0 ? null : this.mayRememberArea(areaOfId(id))),
      (name) => this.say('ok', 'tabs.held', { name }),
    );
  }

  /** The pinned tabs of each area; read again when the hub names another vault. */
  pins = $state.raw() as AreaPins;

  /** The document the reader of the tab Documents shows, with its title. */
  reportShown = $state.raw<{ id: string; title: string } | null>(null);

  /** The title of a thing that is or can be a tab; null while the page does not know it. */
  titleOf(kind: PinKind, id: string): string | null {
    const title =
      kind === 'task'
        ? this.tasks.find((t) => t.id === id)?.title
        : kind === 'plan'
          ? this.snapshot?.plans?.find((p) => p.id === id)?.title
          : this.reportShown?.id === id
            ? this.reportShown.title
            : undefined;
    return title === undefined ? null : markHidden(title);
  }

  /** Pin the task as a tab of the area the person is in, and show it there. */
  pinTask(id: string): void {
    const area = areaOf(this.view);
    const title = this.titleOf('task', id);
    if (area === null || title === null) return;
    this.pins.of(area).pin(pinOf('task', id, title, this.view));
    this.openTaskFull(id);
  }

  /** Show a pinned thing. */
  openPin(tab: string): void {
    const thing = pinnedThing(tab);
    if (thing === null) return;
    if (thing.kind === 'plan') this.openPlan(thing.id);
    else if (thing.kind === 'report') this.openReport(thing.id);
    else if (this.tasks.some((t) => t.id === thing.id)) this.openTaskFull(thing.id);
    // Finished: shown read only; gone: said.
    else void this.openFinishedTask(thing.id);
  }

  /** A finished task that is looked at (read only: the engine reads open tasks only). */
  finishedPeek = $state<Finished['items'][number] | null>(null);
  /** The task the address named, waiting for the list to know it. */
  #route: string | null = null;

  /**
   * The page is a window of one task, or waits for the list to become one: the address is that window's (`#task=<id>`),
   * not the history's (history.ts).
   */
  get oneTask(): boolean {
    return this.solo || this.#route !== null;
  }

  /** The address named a task (`#task=<id>`): it is shown alone as soon as the list has it. */
  openRoute(id: string): void {
    this.#route = id;
    if (this.tasks.some((t) => t.id === id)) this.takeRoute();
  }

  /** The task the address named open in its view (`#view=list&open=<id>`, history.ts), waiting for the list. */
  #openRoute: string | null = null;

  /** ...and whether it fills the page there (a pinned tab). */
  #openFull = false;

  /** The task of #openRoute that came with a link into the shown page (`awaitOpen`), not with the start. */
  #awaitedRoute: string | null = null;

  /**
   * A link `#view=…&open=<id>` came into the page that is drawn already, and the task is not in the list: when the list
   * has not been read yet, the task is opened as soon as it is (true); with the list read, it is gone, and nothing waits
   * (false). `null` lets go of what waited: a place come to by other ways opens no task of an earlier link later.
   */
  awaitOpen(id: string | null, full = false): boolean {
    if (this.#awaitedRoute !== null && this.#openRoute === this.#awaitedRoute) this.#openRoute = null;
    this.#awaitedRoute = null;
    if (id === null || this.tasks.some((t) => t.id === id)) return false;
    if (this.phase === 'ready' && this.cachedAt === null) return false;
    this.#openRoute = id;
    this.#openFull = full;
    this.#awaitedRoute = id;
    return true;
  }

  /**
   * The address named a place (a reload, a copied address, a link opened in a new tab): the page opens on its view,
   * with its task open as soon as the list has it.
   */
  openPlace(
    view: View,
    open: string | null,
    filter?: string,
    kept: { full?: boolean; plan?: string; sort?: string; report?: string; rule?: string; file?: string; path?: string; item?: string; alone?: boolean } = {},
  ): void {
    this.view = view;
    this.#openedOn = null;
    // The filter the address names (a link, a new tab, a reload); an address without one keeps the remembered filter.
    if (filter !== undefined) this.filter = filterOfText(filter);
    // The plan and the order the address names, as for the filter; an order this page does not know is left out. The
    // order is read from the engine once the list is there (`start`).
    if (kept.plan !== undefined) this.planChoice = kept.plan;
    // the document of the tab Documents a link names (a reference opened in a new tab)
    if (kept.report !== undefined) this.reportChoice = kept.report;
    // and the rule whose float is open over it
    if (kept.rule !== undefined) this.ruleChoice = kept.rule;
    // and the file of it shown in the reader
    if (kept.file !== undefined) this.reportFileChoice = kept.file;
    // the learning path a link names (a box of the competence map opened in a new tab)
    if (kept.path !== undefined) this.pathChoice = kept.path;
    if (kept.item !== undefined) this.lookupChoice = kept.item;
    this.docAlone = kept.alone === true;
    if (kept.sort !== undefined) {
      const word = parseSort(kept.sort);
      if (word !== 'default' || kept.sort === 'default') {
        this.sort = word;
        safe(() => this.env.prefs.setItem('tasks-desktop.sort', word));
      }
    }
    this.#openRoute = open;
    this.#openFull = kept.full === true;
    if (open !== null && this.tasks.some((t) => t.id === open)) this.takeRoute();
  }

  /** A view of the tab Learning plans that the address named and the page does not have yet, told once the list is there. */
  #learnMissing: string | null = null;

  /**
   * The address named a view of the tab Learning plans that is planned but not built (learnViews.ts): the page opens
   * where such a link lands, and says so once the list is there (the words of the page are loaded by then).
   */
  openMissingLearnView(view: string): void {
    // A link pasted into a page that is already shown: the view and the words at once.
    if (this.phase === 'ready') {
      this.setView(learnFallback() as View);
      this.say('ok', 'learn.missing', { view, target: translate(this.lang, `nav.${this.view}` as Key) });
      return;
    }
    this.view = learnFallback() as View;
    this.#openedOn = null;
    this.#learnMissing = view;
  }

  /** After a read of the list: the task the address named is shown, or told to be gone. */
  private takeRoute(): void {
    const missing = this.#learnMissing;
    if (missing !== null) {
      this.#learnMissing = null;
      this.say('ok', 'learn.missing', { view: missing, target: translate(this.lang, `nav.${this.view}` as Key) });
    }
    const open = this.#openRoute;
    if (open !== null) {
      this.#openRoute = null;
      if (!this.tasks.some((t) => t.id === open)) this.say('error', 'peek.missing', { id: open });
      else if (this.#openFull) this.openTaskFull(open);
      else this.select(open);
    }
    const id = this.#route;
    if (id === null) return;
    this.#route = null;
    if (!this.tasks.some((t) => t.id === id)) {
      // not open: a finished task (a reference of a report opened in a new tab) is shown read only; else it is told gone
      void this.openFinishedTask(id);
      return;
    }
    this.peeking = false;
    this.select(id);
    this.solo = true;
  }

  /** Open the view in a new tab (a window of the same page), the way a link opens; a refused window is told. */
  openViewApart(view: View): void {
    if (!(this.env.openWindow?.(viewRoute(view)) ?? false)) this.say('error', 'peek.detach_failed');
  }

  /** Open learning path `id` in the view of the paths of a new tab (a middle click on a box of the competence map). */
  openPathApart(id: string): void {
    if (!(this.env.openWindow?.(pathRoute(id)) ?? false)) this.say('error', 'peek.detach_failed');
  }

  /** A task can be detached into a window of its own (the page can open one). */
  get canDetach(): boolean {
    return this.env.openWindow !== undefined;
  }

  /** Open the task in a window of its own; the float here closes. A browser that refuses the window is told. */
  detach(id: string): void {
    const opened = this.env.openWindow?.(taskRoute(id)) ?? false;
    if (opened) this.closePeek();
    else this.say('error', 'peek.detach_failed');
  }

  /**
   * Open the task alone in a new tab, the way a link opens (a middle click or Ctrl+click on it, the context menu,
   * lib/taskApart.ts); this page stays as it is. A browser that refuses the window is told.
   */
  openTaskApart(id: string): void {
    if (!(this.env.openWindow?.(taskRoute(id)) ?? false)) this.say('error', 'peek.detach_failed');
  }

  /** Look at a task without leaving the view: it is selected (its detail is read) and the popup opens over the view. */
  peek(id: string): void {
    this.select(id);
    this.full = false;
    this.peeking = true;
    this.peeks += 1;
  }

  closePeek(): void {
    this.peeking = false;
  }

  /** The choice of the tile Today (the period and the evaluations), kept in this browser. */
  setDailyPrefs(prefs: DailyPrefs): void {
    this.todayState.setDaily(prefs);
  }

  hideTile(tile: Tile): void {
    this.todayState.hide(tile);
  }

  showTile(tile: Tile): void {
    this.todayState.show(tile);
  }

  /** The view a number shows its tasks in. */
  countView(key: CountKey): CountView {
    return this.todayState.countView(key);
  }

  /** Open the tasks behind a number, or close them when they are open. */
  toggleCount(key: CountKey): void {
    this.todayState.toggleCount(key);
  }

  closeCount(): void {
    this.todayState.closeCount();
  }

  setCountView(key: CountKey, view: CountView): void {
    this.todayState.setCountView(key, view);
  }

  /**
   * The key `v` on a number: a number that is closed opens in the view it has (the first press shows what the number
   * holds, it does not skip a view); one that is open goes on to its next view.
   */
  cycleCountView(key: CountKey): void {
    this.todayState.cycleCountView(key);
  }

  /** The tasks of a number in the list, with the status filter that fits (only "doing" and "blocked" have one). */
  openCountInList(key: CountKey): void {
    if (key !== 'doing' && key !== 'blocked') return;
    this.filter = { ...freshFilter(), statuses: [key] };
    this.setView('list');
  }

  /**
   * The tasks made in `days`, from the tile Today, in the list: the filter stays and keeps only the days the tasks were
   * made on (inside a span of the made date it already has), so the list shows the tasks the number counted.
   */
  listCreatedIn(days: { since: string; until: string }): void {
    const had = this.filter.dates.created;
    const from = had?.from && had.from > days.since ? had.from : days.since;
    const to = had?.to && had.to < days.until ? had.to : days.until;
    this.filter = { ...this.filter, dates: { ...this.filter.dates, created: { from, to } } };
    this.setView('list');
  }

  /** The tasks finished in `days`, from the tile Today, in the view Done: its period is these days, its area the filter's. */
  showFinishedIn(days: { since: string; until: string }): void {
    this.setFinishedPrefs({ ...this.finishedPrefs, preset: 'custom', from: days.since, to: days.until });
    this.finishedStartArea = this.finishedArea;
    this.setView('done');
  }

  /**
   * The tasks behind a day (or week) chosen in the history, by what the figure counts (`DAY_CHOICE`): made in those
   * days or changed in them in the list, with the filter narrowed to the days (it stands in the filter bar and is taken
   * off there); finished in them in the view Done. Back leads to the history again.
   */
  showHistoryDays(choice: DayChoice, days: { since: string; until: string }): void {
    if (choice === 'finished') {
      // an engine without the finished tasks has no view of them: nothing to show, and nothing is changed
      if (this.can('finished')) this.showFinishedIn(days);
      return;
    }
    if (choice === 'created') {
      this.listCreatedIn(days);
      return;
    }
    this.filter = { ...this.filter, dates: { ...this.filter.dates, updated: { from: days.since, to: days.until } } };
    this.setView('list');
  }

  /** Put the block `tile` before (or after) `target`; `visible` are the blocks on the page, for the number said aloud. */
  moveTile(tile: OrderedTile, target: OrderedTile, after: boolean, visible: readonly OrderedTile[]): void {
    this.todayState.move(tile, target, after, visible);
  }

  /** The blocks are not in the standard order (what "reset the order" would change). */
  get tileOrderChanged(): boolean {
    return this.todayState.orderChanged;
  }

  resetTileOrder(): void {
    this.todayState.resetOrder();
  }

  showTiles(): void {
    this.todayState.showAll();
  }

  setTheme(theme: Theme): void {
    this.prefs.setTheme(theme);
  }

  // ── start ─────────────────────────────────────────────────────────────

  /** Bring the page up. `code` is a pairing code taken from the address. */
  async start(code: string | null): Promise<void> {
    this.stream.resume();
    this.phase = 'starting';
    if (code) this.pendingCode = code;
    let stored = safe(() => this.env.session.getItem(TOKEN_KEY));
    // A tab without a session and without a code (opened from a link) takes the session of an open tab of the page.
    if (!stored && !code && this.env.askSession) {
      stored = await this.env.askSession((late) => this.takeLateSession(late));
      if (stored) {
        const taken = stored;
        safe(() => this.env.session.setItem(TOKEN_KEY, taken));
      }
    }
    // The session of the tab was handed to the client: when it is gone from it later, the hub refused it.
    let given = false;

    // The first picture comes from the cache, before the hub has answered
    // (and when it does not). Only a tab that was paired shows one. A cache
    // that does not answer in a moment is a miss.
    if (stored) {
      const cached = await within(this.env.cache.load(), 1500);
      if (cached && this.tasks.length === 0) {
        // The views are drawn from here on and ask the hub at once (the view the page was left on): they carry the
        // session of this tab. Without it their first question is refused and the page believes the session is lost.
        this.env.hub.setToken(stored);
        this.env.hub.onUnauthorized = () => this.lostSession();
        given = true;
        this.#showCached(cached);
        // The list is of the vault the hub read when it was saved. A hub that reads another one now (chosen in another
        // tab, or its settings changed) would answer the views of this page for that vault beside a list of the old
        // one. The first picture does not wait for the hub (that is the use of the cache); the hub is asked at once
        // (no engine, a moment) and a list of another vault is taken away as soon as it says so.
        void this.dropCacheOfAnotherVault(cached);
      }
    }

    for (;;) {
      try {
        const hello = await this.env.hub.hello();
        this.#hubInstance = hello.instance;
        this.#offered = hello;
        this.hubState = 'here';
        this.appVersion = hello.build ? `${hello.version} (${hello.build})` : hello.version;
        if (!hello.engine.ready) {
          this.problem = hello.engine.problem ?? 'unknown';
          // A tab that was paired keeps its session here too: the Info dialog and its report (the hub answers
          // them without an engine) are for exactly this page. A session that is gone is told by the first 401.
          if (stored && given && !this.env.hub.hasToken) stored = null;
          else if (stored && !this.env.hub.hasToken) {
            this.env.hub.setToken(stored);
            this.env.hub.onUnauthorized = () => this.lostSession();
            given = true;
          }
          // A page opened with a pairing code (the first double click) while the hub is not set up: the steps of the
          // first start are routes of the session, so the code is traded now, once, and not only when the engine is
          // ready. A code that is refused stays for the trade after the loop, which says what went wrong.
          if (this.env.mode !== 'web' && !this.env.hub.hasToken && this.pendingCode) {
            const code = this.pendingCode;
            try {
              const fresh = await this.env.hub.exchange(code);
              safe(() => this.env.session.setItem(TOKEN_KEY, fresh));
              this.env.hub.setToken(fresh);
              this.env.hub.onUnauthorized = () => this.lostSession();
              stored = fresh;
              given = true;
              if (this.pendingCode === code) this.pendingCode = null;
            } catch {
              // Left to the trade after the loop.
            }
          }
          this.phase = 'unavailable';
          // The vaults of the hub need no engine: another one can be chosen while this one does not work (the menu
          // "Project" offers them as soon as they are read). Once per start: a hub with one vault has no list, and
          // asking it every 5 s gets the same answer (`#hubVault` is null then; an error leaves it unset, asked again).
          if (this.env.mode !== 'web' && this.env.hub.hasToken && this.#hubVault === undefined) void this.loadVaults();
          // The steps of the first start the hub offers for what it misses (not in the web variant: no hub). Read again
          // when what is missing changed.
          if (this.env.mode !== 'web' && this.setupState.info?.problem !== this.problem) await this.setupState.load();
          await this.env.sleep(5000);
          if (this.stopped) return;
          continue;
        }
        // An engine that is not there says nothing about what it can do.
        this.capabilities = hello.engine.capabilities;
        this.#leaveViewsNotThere();
        break;
      } catch {
        this.connection = 'offline';
        // A list from the cache stays on the screen: that is its use. So does the card of the first start while the
        // program is being installed: that stops this hub, and the card says so ("offline" would ask to start it).
        if (this.tasks.length === 0 && !this.setupState.installing) this.phase = 'offline';
        await this.env.sleep(3000);
        if (this.stopped) return;
      }
    }

    // A session the hub refused while this waited is not the one to go on with.
    if (stored && given && !this.env.hub.hasToken) stored = null;
    let token = stored;
    // The code of the address, or a newer one that was pasted while this waited for the hub or for the answer
    // to the one before. A code that works ends it; one that is refused makes room for the next.
    let offered = this.pendingCode;
    this.pendingCode = null;
    let refused = false;
    let limited = false;
    let tries = 0;
    while (offered) {
      try {
        const fresh = await this.env.hub.exchange(offered);
        safe(() => this.env.session.setItem(TOKEN_KEY, fresh));
        token = fresh;
        this.pendingCode = null;
        break;
      } catch (error) {
        // A code that is spent or too old: the session of this tab, if it has one, is still good. Only a
        // refusal of the hub (a 4xx) says "used up or too old"; a hub that did not answer says nothing of it, and
        // one that turned it away for too many attempts (a 429) did not look at it: it is tried again.
        limited = error instanceof ApiError && error.status === 429;
        refused = !limited && error instanceof ApiError && error.status >= 400 && error.status < 500;
        if (limited && tries < EXCHANGE_RETRIES) {
          tries += 1;
          await this.env.sleep(EXCHANGE_RETRY_MS);
          if (this.stopped) return;
          // A link pasted during the wait goes on in place of this one.
          if (!this.pendingCode) continue;
        }
      }
      offered = this.pendingCode;
      this.pendingCode = null;
      tries = 0;
    }
    // An open tab answered while this waited for the hub. A code that worked goes first.
    const late = this.lateSession;
    this.lateSession = null;
    if (!token && late) {
      safe(() => this.env.session.setItem(TOKEN_KEY, late));
      token = late;
    }
    // Said only when the code left the tab without a session.
    this.pairRefused = !token && refused;
    this.pairLimited = !token && limited;
    if (!token) {
      this.phase = 'needs_pairing';
      this.tasks = [];
      this.cachedAt = null;
      return;
    }
    this.env.hub.setToken(token);
    this.sessionHeld = true;
    this.env.hub.onUnauthorized = () => this.lostSession();

    // A tab paired just now (every start of the hub: its sessions ended with the one before) had no session to show the
    // kept list with. The first list of a hub that just started is the engine reading the whole vault, seconds: the
    // kept one stands until then. Beside the read, never before it.
    if (this.cachedAt === null) {
      // The session of before was refused while this waited: the tab has a new one, nothing is left to pair.
      if ((this.phase as Phase) === 'needs_pairing') this.phase = 'starting';
      void this.#showCachedWhileReading();
    }
    await this.refresh();
    if (!this.env.hub.hasToken || this.stopped) return;
    // The hub found out with this first list that the vault cannot be read (a marker file changed after its start): the
    // page waits for it as it does when `hello` says so from the beginning.
    if ((this.phase as Phase) === 'unavailable') {
      const now = await this.env.hub.hello().catch(() => null);
      if (this.stopped) return;
      if (now && !now.engine.ready) return this.start(null);
    }
    void this.followStream();
  }

  /**
   * A pairing code that arrives after the page was loaded (a link pasted into the tab that is open: the
   * browser then changes only the fragment and does not reload). Without a session it is traded at once; a
   * page that is still starting picks it up when it gets there; a paired page keeps its session.
   */
  offerCode(code: string): void {
    if (this.sessionHeld) {
      // The page may not know yet that its hub was replaced (the link was pasted before the next look at the hub):
      // kept for the moment it finds out, as long as a pairing code lives.
      this.#lateCode = { code, at: this.env.now() };
      return;
    }
    // A page that outlived its hub pairs with the new one where it stands: a start anew would throw away what is typed.
    if (this.hubState === 'replaced') {
      void this.pairAgain({ code });
      return;
    }
    this.pendingCode = code;
    if (this.phase === 'needs_pairing') void this.start(code);
  }

  /**
   * An open tab answered after the wait. A tab that offers to pair takes the session now; one still on its way there
   * (waiting for the hub) takes it when it gets there, since the question is not asked again. A tab that has paired
   * since keeps its own.
   */
  private takeLateSession(token: string): void {
    if (this.stopped || this.sessionHeld) return;
    if (this.phase !== 'needs_pairing') {
      this.lateSession = token;
      return;
    }
    safe(() => this.env.session.setItem(TOKEN_KEY, token));
    void this.start(null);
  }

  stop(): void {
    clearTimeout(this.#aiDesktopRetry);
    this.#finishedAbort?.abort();
    this.#handoffStop?.();
    this.stream.stop();
    this.checkState.invalidate();
    this.matrixState.invalidate();
    this.graphState.invalidate();
    this.stream.cut();
  }

  /** The session of this tab was confirmed (a token held for the cached list only is not that). */
  private sessionHeld = false;

  /**
   * Where the hub of this page is. `gone`: it does not answer (a hub in the background ends itself ten minutes after
   * its last page, and a tab the browser put to sleep is no page). `replaced`: a hub answers, but not the one the page
   * was paired with; its session ended with the old hub. In both the page keeps what it shows and what was typed into
   * it, and says how to go on (App.svelte); nothing is written until a hub takes it again.
   */
  hubState = $state<HubState>('here');
  /** The instance of the hub the page was started with (`hello`); null before the first answer and in the web variant. */
  #hubInstance: string | null = null;
  #watchingHub = false;
  #judgingLoss = false;

  /** The instance of the hub that answers now, or null when none does. `hello` needs no session. */
  private async hubNow(): Promise<string | null> {
    try {
      return (await this.env.hub.hello()).instance;
    } catch {
      return null;
    }
  }

  /**
   * A request or the stream failed without an answer: ask the hub who it is until one answers. The same hub: the page
   * reads again and its stream connects at once. Another one: `newHub`. One watcher at a time; none in the web variant
   * (no hub) or before the page knew its hub.
   */
  private async watchHub(): Promise<void> {
    if (this.#watchingHub || this.stopped || this.env.mode === 'web' || this.#hubInstance === null) return;
    if (this.hubState === 'replaced') return;
    this.#watchingHub = true;
    let wait = HUB_PROBE_MS;
    try {
      for (;;) {
        // A hidden tab asks nothing: its focus (`focused`) wakes the watcher again.
        if (this.env.visible && !this.env.visible()) {
          await this.watchSleep(HUB_PROBE_MAX_MS);
          if (this.stopped) return;
          continue;
        }
        const instance = await this.hubNow();
        // (Read anew: another answer may have found a new hub while this one was awaited.)
        if (this.stopped || (this.hubState as HubState) === 'replaced') return;
        if (instance === null) {
          this.hubState = 'gone';
          await this.watchSleep(wait);
          wait = Math.min(wait * 2, HUB_PROBE_MAX_MS);
          if (this.stopped) return;
          continue;
        }
        if (instance !== this.#hubInstance) {
          this.newHub();
          return;
        }
        const was = this.hubState;
        this.hubState = 'here';
        if (was === 'gone') {
          // Not at the end of the stream's backoff (up to half a minute): now.
          this.#wakeStream?.();
          void this.refresh();
        }
        return;
      }
    } finally {
      this.#watchingHub = false;
    }
  }

  /**
   * The hub said its status changed (`event: status`): `hello` is read again. An engine that is not ready any more
   * (the vault holds no area) is waited for as at the start, which says what is wrong and offers the steps; the
   * stream ends until then. An answer that does not come leaves the page as it is.
   */
  private async readStatusAgain(): Promise<void> {
    if (this.stopped || this.#streamPaused || this.#readingStatus) return;
    this.#readingStatus = true;
    let hello: Awaited<ReturnType<typeof this.env.hub.hello>>;
    try {
      hello = await this.env.hub.hello();
    } catch {
      return;
    } finally {
      this.#readingStatus = false;
    }
    if (this.stopped || this.#streamPaused || hello.engine.ready) return;
    // The loop of the stream ends (it sees no session for it) instead of opening a stream again, which would say the
    // same status and start one more wait; the stream follows again once the engine is there (`followStream`).
    this.#streamPaused = true;
    this.stream.cut();
    void this.start(null);
  }
  /** The page waits for the engine after a status event: no stream until it is there. */
  #streamPaused = false;
  /** A status event is being read: another one that comes meanwhile is the same news. */
  #readingStatus = false;

  /** Ends the wait of `watchHub` before its next question (`focused`). */
  #wakeWatch: (() => void) | null = null;

  /** The wait of `watchHub` between two questions, ended early by the focus of the window. */
  private watchSleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const wake = (): void => {
        if (this.#wakeWatch === wake) this.#wakeWatch = null;
        resolve();
      };
      this.#wakeWatch = wake;
      void this.env.sleep(ms).then(wake);
    });
  }

  /**
   * Before the stream tries again: is the hub still the one of this page? A new one would refuse the stream (401), and
   * that refusal would empty the page (`dropSession`); asked first, the page keeps what it shows.
   */
  private async beforeStreamRetry(): Promise<void> {
    if (this.stopped || this.env.mode === 'web' || this.#hubInstance === null || this.hubState === 'replaced') return;
    const instance = await this.hubNow();
    if (this.stopped) return;
    if (instance === null) void this.watchHub();
    else if (instance !== this.#hubInstance) this.newHub();
    else if (this.hubState === 'gone') this.hubState = 'here';
  }

  /**
   * Another hub answers than the one the page was paired with (the old one ended, a new one was started). The session
   * is gone with the old hub, so nothing more is asked with it; the list, the open task and what was typed stay on the
   * page until the new hub takes it (`pairAgain`).
   */
  private newHub(): void {
    if (this.hubState === 'replaced') return;
    this.hubState = 'replaced';
    this.#sessionGen += 1;
    this.sessionHeld = false;
    this.pairRefused = false;
    this.pairLimited = false;
    safe(() => this.env.session.removeItem(TOKEN_KEY));
    this.env.hub.setToken(null);
    this.stream.cut();
    this.connection = 'offline';
    // A link that was pasted a moment before the page knew: used now.
    const late = this.#lateCode;
    this.#lateCode = null;
    if (late !== null && this.env.now() - late.at <= LATE_CODE_MS) void this.pairAgain({ code: late.code });
    // The window has the focus already: no focus event comes to ask the other tabs for a session of the new hub.
    else if (this.env.hasFocus?.()) void this.askForNewSession();
  }
  /** A pairing code offered while the page still believed in its old hub, and when. */
  #lateCode: { code: string; at: number } | null = null;
  /** Counts the sessions of the page: a judgement of a lost session that was asked for an earlier one is dropped. */
  #sessionGen = 0;

  /**
   * The page takes the new hub: with a pairing code (a link pasted into this tab) or with the session of the tab the
   * new start opened. Nothing of the page is thrown away; the list is read again and the stream follows. A code or a
   * session the hub refuses leaves the page as it was, and says so.
   */
  private async pairAgain(by: { code: string } | { token: string }): Promise<void> {
    if (this.hubState !== 'replaced' || this.#pairingAgain) return;
    this.#pairingAgain = true;
    try {
      let hello: Awaited<ReturnType<typeof this.env.hub.hello>>;
      try {
        hello = await this.env.hub.hello();
      } catch {
        return;
      }
      const token = 'code' in by ? await this.env.hub.exchange(by.code) : by.token;
      // A session handed over by another tab is tried before the page believes in it: one the hub refuses must not
      // become the page's own (its refusal would empty the page). A refusal here throws, and the page stays as it was.
      this.env.hub.onUnauthorized = () => undefined;
      this.env.hub.setToken(token);
      try {
        if (!('code' in by)) await this.env.hub.snapshot(null);
      } catch (error) {
        this.env.hub.setToken(null);
        throw error;
      }
      safe(() => this.env.session.setItem(TOKEN_KEY, token));
      this.env.hub.onUnauthorized = () => this.lostSession();
      this.#hubInstance = hello.instance;
      this.#offered = hello;
      this.#sessionGen += 1;
      this.sessionHeld = true;
      this.hubState = 'here';
      // The new hub is often a new build: what it can do and what it is called are its own.
      this.appVersion = hello.build ? `${hello.version} (${hello.build})` : hello.version;
      if (!hello.engine.ready) {
        // Its engine is not up: the start of the page knows how to wait for it.
        void this.start(null);
        return;
      }
      this.capabilities = hello.engine.capabilities;
      await this.refresh();
      if (!this.env.hub.hasToken || this.stopped) return;
      void this.followStream();
    } catch {
      this.say('error', 'hub.replaced.refused');
    } finally {
      this.#pairingAgain = false;
    }
  }
  #pairingAgain = false;

  /**
   * The tab got the focus while it waits for a new hub (or found it while it had the focus): an open tab of the page
   * may hold a session of it by now. Every question listens for a late answer: the kit ends the listener of the one
   * before when the next one starts, so a page that asks on each focus holds one late listener.
   */
  private async askForNewSession(): Promise<void> {
    if (this.hubState !== 'replaced' || !this.env.askSession) return;
    let token: string | null;
    try {
      token = await this.env.askSession((late) => void this.pairAgain({ token: late }));
    } catch {
      // The question could not be asked: the next focus asks again.
      return;
    }
    if (token) await this.pairAgain({ token });
  }

  /**
   * The hub refused the session (a 401). When another hub answers than the one of this page, that is `newHub` and the
   * page stays as it is; any other refusal (the session was ended, the hub forgot it) empties the page as before.
   * The hub is asked only while the stream is down: a live stream is of the page's own hub.
   */
  private lostSession(): void {
    if (this.hubState === 'replaced') return;
    const ask = !this.stopped && this.#hubInstance !== null && this.env.mode !== 'web' && !this.stream.open && this.sessionHeld;
    if (!ask) {
      this.dropSession();
      return;
    }
    if (this.#judgingLoss) return;
    this.#judgingLoss = true;
    const asked = this.#sessionGen;
    void this.hubNow().then((instance) => {
      this.#judgingLoss = false;
      // Judged for the session that was refused: the page found a new hub meanwhile, or paired again since.
      if (this.#sessionGen !== asked || (this.hubState as HubState) === 'replaced') return;
      if (!this.stopped && instance !== null && instance !== this.#hubInstance) this.newHub();
      else this.dropSession();
    });
  }

  /**
   * Sign this tab's session out: the hub is asked to end it (its streams end with it, the token is dead), and the page
   * goes to the pairing state whatever the hub answers, also when it does not answer at all. The web variant has no hub.
   */
  async signOut(): Promise<void> {
    if (this.env.mode === 'web') return;
    this.#sessionGen += 1;
    await signOut(
      () => this.env.hub.logout(),
      () => this.dropSession(),
    );
  }

  private dropSession(): void {
    this.sessionHeld = false;
    // The loss is not about a code that was refused at the start.
    this.pairRefused = false;
    this.pairLimited = false;
    // What was asked of the hub is not valid without the session: the dialogs and the graph close, the job is forgotten.
    this.closeGraph();
    this.closeMatrix();
    this.closeChecks();
    this.checkState.forget();
    this.attached = null;
    // The views and groupings were read with the session: they are read again once the tab is paired again.
    this.viewsState.forget();
    this.#viewsRev = undefined;
    safe(() => this.env.session.removeItem(TOKEN_KEY));
    this.env.hub.setToken(null);
    this.stream.cut();
    this.phase = 'needs_pairing';
    this.connection = 'offline';
    this.tasks = [];
    this.snapshot = null;
    this.#order = null;
    this.next = null;
    this.nextLeftOut = NO_CATEGORIES;
    this.nextFor = null;
    this.waits = null;
    this.waitsFor = null;
    this.hubAreas = [];
    this.exportAsk = null;
    this.links = null;
    this.detail = { state: 'none' };
    this.cachedAt = null;
    this.etag = null;
  }

  // ── reading ───────────────────────────────────────────────────────────

  /**
   * Read the list again. One at a time: a change that arrives while a read
   * is running makes exactly one more read after it. A caller that arrives
   * then waits for that read too, so what it awaits is a list that is
   * current (a write has just made a task that the read under way may not
   * have seen).
   */
  refresh(): Promise<void> {
    if (this.loop) {
      this.dirty = true;
      return this.loop;
    }
    this.loop = (async () => {
      try {
        do {
          this.dirty = false;
          await this.readOnce();
        } while (this.dirty && !this.stopped);
      } finally {
        this.loop = null;
        this.readingVault = false;
      }
    })();
    return this.loop;
  }

  private async readOnce(): Promise<void> {
    const hub = this.env.hub;
    const seq = ++this.#reads;
    if (!this.snapshot) this.readingVault = true;
    try {
      // The vault the hub reads tells whether the remembered filter is of it: asked beside the list (it needs no
      // engine) and awaited before the list is put on the page, so that the filter of another vault is never drawn
      // on the tasks of this one.
      const named = this.#hubVault === undefined ? this.loadVaults() : null;
      // A conditional request only when the whole document is held: the
      // cache holds a part of it, and a "not modified" must not leave that
      // part standing in for the list.
      const result = await hub.snapshot(this.snapshot ? this.etag : null);
      this.#slowFirstReads = 0;
      if (named) await within(named, 1500);
      if (result.kind === 'fresh') {
        // What the agents did since the list before (only against a whole list the page held, not the first one).
        const before = this.snapshot ? this.tasks : null;
        this.snapshot = result.doc;
        this.tasks = result.doc.tasks;
        if (before && this.aiFeatures) this.sayAgentNews(agentNews(before, result.doc.tasks));
        this.etag = result.etag;
        if (this.sort !== 'default') void this.readOrder();
        this.checkState.listChanged();
        // A reminder in the list just read is told now, not at the next beat of the clock (up to 30 s): notices switched
        // on while the list was still read (a page shown from its cache) told nothing then. Each is told once a day.
        this.tellDueReminders();
      }
      this.cachedAt = null;
      this.phase = 'ready';
      if (this.connection === 'offline') this.connection = 'reconnecting';
      this.keepSelection();
      this.takeRoute();
      this.takeIntentRoute();
      if (this.#arriving && seq > this.#arriving.before) {
        const have = new Set(this.tasks.map((t) => t.id));
        this.#arriving.late += 1;
        if ([...this.#arriving.ids].every((id) => have.has(id)) || this.#arriving.late >= LATE_READS) this.#arriving = null;
      }
      // The same: a write under way has not said where its tasks went, so a mark is not judged by a list read meanwhile.
      if (!this.saving) this.marks = pruneMarks(this.marks, this.tasks, this.#arriving?.ids);
      // What is needed beside the list is read after it is shown: each of
      // these is one more Neovim process of the hub.
      void this.readBeside();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      if (error instanceof ApiError && error.code === 'engine_unavailable') {
        this.phase = 'unavailable';
        return;
      }
      // The first list ran out of the time a request may take. After the guard's 408 the hub goes on reading the vault
      // (a large one, read for the first time, takes minutes) and keeps what it read: asked again at once, the page
      // waits for that same scan. After the engine's 504 the scan was given up; the next one starts anew but finds
      // the files read once (on 2026-11-28 the second try took 15 s where the first ran past the limit). Either way
      // the page stays "reading" instead of saying "offline". A few times, then it is told as any failure.
      if (!this.snapshot && isSlowRead(error) && this.#slowFirstReads < FIRST_READ_RETRIES && !this.stopped) {
        this.#slowFirstReads += 1;
        this.dirty = true;
        return;
      }
      this.#slowFirstReads = 0;
      if (this.tasks.length === 0) this.phase = 'offline';
      this.connection = 'offline';
      void this.watchHub();
    }
  }

  /**
   * Keep the list in the browser, unless exactly this one was kept a moment ago: the page asks again on every stream
   * that opens and every focus, and "not modified" is the same list. Writing it once more would only make it likelier
   * that a list is under way to the browser when the class of an area changes. After `KEEP_AGAIN_MS` it is written
   * again, so that the age a start shows for it stays true.
   */
  private keepList(list: CachedList, doc: Snapshot): void {
    const hubVault = this.vaultList?.active ?? null;
    const last = this.#kept;
    const sameList = last !== null && (last.doc === doc || (list.etag !== null && last.etag === list.etag));
    if (sameList && last.areas === this.hubAreas && last.hubVault === hubVault && list.savedAt - last.at < KEEP_AGAIN_MS) return;
    this.#kept = { doc, etag: list.etag, areas: this.hubAreas, hubVault, at: list.savedAt };
    void this.env.cache.save({ ...list, hubVault });
  }

  private clearKept(): Promise<void> {
    this.#kept = null;
    return this.env.cache.clear();
  }

  /** The classes of the areas, the cache, and the next task. */
  private async readBeside(): Promise<void> {
    void this.loadEngineLists();
    void this.loadEnums();
    const doc = this.snapshot;
    if (!doc) return;
    // The vaults first: the answer does not depend on the classes, and a failure of those must not skip it.
    await this.loadVaults();
    try {
      // The classes come from `areas.json`, read when the hub started: they
      // are read once, and again when an area appears that was not there, or when the
      // hub says it read them again (the web variant does, when the file in the folder changed).
      const known = new Set(this.hubAreas.map((a) => a.name));
      const moved = this.classesMoved;
      if (this.hubAreas.length === 0 || moved || doc.tasks.some((t) => !known.has(t.area))) {
        const reading: Promise<HubAreas> = (this.areasRead ??= this.env.hub.areas().finally(() => {
          if (this.areasRead === reading) this.areasRead = null;
        }));
        this.areasNewest = reading;
        let read: HubAreas;
        try {
          read = await reading;
        } catch (error) {
          // The classes changed and the new ones could not be read: the old ones no longer stand, nothing is released
          // until they are read (an empty list is read again with the next list).
          // What is kept in the browser rests on the old classes too: it goes, and a list is kept again once they are read.
          if (moved && this.areasNewest === reading) {
            this.hubAreas = [];
            void this.clearKept();
          }
          throw error;
        }
        // Only the newest question sets the classes: an older one that is answered late carries the classes of before.
        if (this.areasNewest === reading) {
          this.hubAreas = read.areas;
          this.classesMoved = false;
          this.pins.settle();
        }
      }
      // A read beside the list that joined the question before the change has no say: the classes it holds are old.
      if (!this.classesMoved) {
        const list = cacheableList(doc, this.etag, this.hubAreas, this.env.now());
        // The list is kept with the vault the hub reads, so that a start can tell a list of another vault.
        if (list) this.keepList(list, doc);
        else void this.clearKept();
      }
    } catch {
      // No classes, no cache: nothing is written.
    }
    void this.loadLinks();
    // The views are files of their own: read at the start, after a write of one, when the tab is entered and, while it is
    // shown, when they changed (the snapshot's `views_rev`, from outside say). A change of a task does not change a view:
    // reading them after every write elsewhere would be one more engine call in front of the next write.
    if (this.#viewsRev === undefined || (this.view === 'views' && this.viewsBehind(doc))) void this.readViews();
    // Not on the board: its bar needs the fields only for the form of a new view, asked when the board is opened (a
    // question after every write there would stand in front of the next one).
    if (this.view === 'views') void this.viewsState.loadGroupings();
    if (this.view === 'today') await Promise.all([this.loadNext(), this.loadWaits()]);
  }

  /** The rev the links are being asked for. */
  private linksAsked: string | null = null;

  /** The links between areas, once per state of the vault. An engine without them leaves the page to read them from the list. */
  private async loadLinks(): Promise<void> {
    const rev = this.snapshot?.rev;
    if (!this.can('links') || this.capabilities === null || rev === undefined || this.links?.rev === rev) return;
    // One question per state: a read that arrives while the answer is on its way does not ask again.
    if (this.linksAsked === rev) return;
    this.linksAsked = rev;
    try {
      const doc = await this.env.hub.links();
      // An answer for a state that has gone by meanwhile is not kept; the next read asks again.
      if (this.snapshot?.rev === doc.rev) {
        this.links = doc;
        this.linksFailed = false;
      }
    } catch {
      // The links read from the list stand in, and no older state of the engine's answer is shown.
      this.links = null;
      this.linksFailed = true;
    } finally {
      if (this.linksAsked === rev) this.linksAsked = null;
    }
  }

  /** The areas a task touches when that is more than its own (from the links), else none. */
  crossAreas(id: string): string[] {
    const touched = this.crossIndex.get(id);
    return touched && touched.size >= 2 ? [...touched].sort() : [];
  }

  /** The kept list is the first picture; the first list of the hub takes its place. */
  #showCached(cached: CachedList): void {
    this.tasks = cached.tasks;
    this.cachedGroups = cached.areaGroups ?? [];
    this.cachedAt = cached.savedAt;
    this.phase = 'ready';
  }

  /**
   * The kept list for a page that has its session and waits for the first list. The hub answers already, so it is asked
   * for its vault before anything is drawn (it needs no engine for it): a list of another vault never shows.
   */
  async #showCachedWhileReading(): Promise<void> {
    const waits = () => !this.stopped && this.sessionHeld && this.phase === 'starting' && this.snapshot === null;
    const [cached, now] = await Promise.all([
      within(this.env.cache.load(), 1500),
      this.hubVaultName().catch(() => null),
    ]);
    if (!cached || !waits()) return;
    if (now !== null && cached.hubVault !== undefined && now.name !== cached.hubVault) {
      void this.clearKept();
      return;
    }
    this.#showCached(cached);
  }

  /** Take the cached list away when the hub names another vault than the one it was saved of. */
  private async dropCacheOfAnotherVault(cached: CachedList): Promise<void> {
    let now: { name: string | null };
    try {
      now = await this.hubVaultName();
    } catch {
      return; // A hub that does not answer says nothing against the list.
    }
    if (cached.hubVault === undefined || now.name === cached.hubVault) return;
    void this.clearKept();
    // Only while the cached list is what is shown: a list the hub sent meanwhile stays.
    if (this.cachedAt !== cached.savedAt) return;
    this.tasks = [];
    this.cachedAt = null;
    this.select(null);
    this.marks = [];
    this.phase = 'starting';
  }

  /** The name of the vault the hub reads now (`null`: a hub with one vault and no list); fails when the hub does not answer. */
  private async hubVaultName(): Promise<{ name: string | null }> {
    try {
      return { name: (await this.env.hub.vaults()).active };
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return { name: null };
      throw error;
    }
  }

  /** Read the list of vaults; a hub without one (404) simply has no menu entries. */
  async loadVaults(): Promise<void> {
    const read = await this.vaultsState.read();
    // A hub with one vault and no list names none: the remembered filter stays as it is.
    if (read === 'none') {
      this.#hubVault = null;
      this.#nameVault(null);
    }
    if (read !== 'ok' || this.vaultList === null) return;
    // A filter made in another vault (chosen in another tab, or in the settings of the hub) is not taken over: its
    // areas, tags and plans are not those of this one. A filter that does not say its vault is now of this one.
    const active = this.vaultList.active;
    this.#hubVault = active;
    this.#nameVault(active);
    this.keepDraftsFor(active);
    if (this.#filterVault !== undefined && this.#filterVault !== active) this.forgetFilterOfAnotherVault(active);
    else if (this.#filterVault === undefined) this.filter = { ...this.#filter };
  }

  /** The hub named the vault it reads (`null`: it has no list): what is kept per vault is that one's from now on. */
  #nameVault(vault: string | null): void {
    if (safe(() => this.env.vaultScope?.read(vault))) this.#takeVaultPrefs();
  }

  /**
   * The filter in memory was made in another vault: it goes. What is saved is left alone: it may be the one that
   * another tab made for that vault a moment ago, and this page has nothing better to put there.
   */
  private forgetFilterOfAnotherVault(active: string): void {
    this.#filter = freshFilter();
    this.#filterVault = active;
    // The text search belongs to the words that are gone.
    this.scheduleTextSearch('', 0);
  }

  /** Whether the Info dialog can be opened: a running page, or one whose engine is not there (needs a session). */
  get canAbout(): boolean {
    return this.aboutState.available;
  }

  /** Open the Info dialog (APP-09); `focus` says what the person came for, so that the keyboard lands there. */
  openAbout(focus: 'info' | 'report' = 'info'): void {
    this.aboutState.open(focus);
  }

  closeAbout(): void {
    this.aboutState.close();
  }

  openVaults(): void {
    this.vaultsState.open();
    // The file may have been made or changed since the stream began.
    if (this.vaultsState.managing) void this.readMarker();
  }

  /** Another folder can be chosen instead of the vaults of a hub (`Env.chooseFolder`, the web variant). */
  get canChooseFolder(): boolean {
    return this.env.chooseFolder !== undefined;
  }

  /** Leave this folder for the way in, where another one is chosen. */
  chooseFolder(): void {
    if (this.refusedWhileChapterDrafts() || this.refusedWhileChecklistUnsaved()) return;
    this.env.chooseFolder?.();
  }

  /** The vaults of the web variant (`Env.folderVaults`), or `null` where there are none or before they were read. */
  folderVaultList = $state.raw<FolderVault[] | null>(null);
  /** A switch to another folder is under way: the page is about to load again. */
  folderSwitching = $state(false);

  /** Read the folders used before. A list that cannot be read shows none: switching is a convenience. */
  async loadFolderVaults(): Promise<void> {
    if (!this.env.folderVaults) return;
    try {
      this.folderVaultList = await this.env.folderVaults.list();
    } catch {
      this.folderVaultList = null;
    }
  }

  /**
   * Read another folder of the web variant. Called from the click: the browser may have to be asked for the folder,
   * which it allows only inside one. Refused while a change is written (leaving the page would cut it off).
   */
  async selectFolderVault(id: string): Promise<void> {
    const vaults = this.env.folderVaults;
    if (!vaults || this.folderSwitching) return;
    if (this.folderVaultList?.find((v) => v.id === id)?.active) return;
    if (this.refusedWhileSaving() || this.refusedWhileChapterDrafts() || this.refusedWhileChecklistUnsaved()) return;
    this.folderSwitching = true;
    let result: Awaited<ReturnType<typeof vaults.select>>;
    try {
      result = await vaults.select(id);
    } catch {
      result = 'denied';
    }
    if (result === 'switched') return;
    this.folderSwitching = false;
    if (result === 'denied') this.say('error', 'web.vault.denied');
    if (result === 'gone') this.say('error', 'web.vault.gone');
    if (result === 'busy') this.say('error', 'write.busy');
    await this.loadFolderVaults();
  }

  closeVaults(): void {
    this.vaultsState.close();
  }

  /** Read another vault. What the page holds of the old one (the list, the cache) goes; the page loads again. */
  async selectVault(name: string): Promise<void> {
    if (this.vaultList?.active === name) return;
    if (this.refusedWhileChapterDrafts()) return;
    // The page loads again for the other vault: what was typed into an entry of a checklist is written first, and what
    // cannot be (a conflict, a failure) keeps the page where it is.
    if (!(await this.saveChecklists())) {
      this.say('error', 'vault.switch.unsaved');
      return;
    }
    this.switchingVault = true;
    let done = false;
    try {
      done = await this.vaultsState.select(name, async () => {
        // The list that is cached belongs to the vault that was left.
        await this.clearKept();
        // The page that loads next starts with what is kept for that vault; what is kept for this one stays.
        const scope = this.env.vaultScope;
        if (scope) return void safe(() => scope.next(name));
        // The areas, tags and plans of a filter are those of the vault that was left; the empty one is the new vault's.
        this.#hubVault = name;
        this.filter = freshFilter();
      });
    } finally {
      // Not switched: the entries take input again. Switched: the page loads again, they stay as they are.
      if (!done) this.switchingVault = false;
    }
    if (done) this.env.reload?.(true);
  }

  addVault(name: string, path: string): Promise<boolean> {
    return this.vaultsState.add(name, path);
  }

  removeVault(name: string): Promise<void> {
    return this.vaultsState.remove(name);
  }

  /**
   * Read the vault `name` from the folder `path` (it moved; nothing is moved or copied). The vault that is read: what the
   * page holds of the old folder (the cache) goes and the page loads again, as for another vault. True when it was done.
   */
  async moveVault(name: string, path: string): Promise<boolean> {
    const isRead = this.vaultList?.active === name;
    if (isRead && this.refusedWhileChapterDrafts()) return false;
    if (isRead && !(await this.saveChecklists())) {
      this.say('error', 'vault.switch.unsaved');
      return false;
    }
    if (isRead) this.switchingVault = true;
    let result: 'moved' | 'reread' | null = null;
    try {
      result = await this.vaultsState.move(name, path, async () => {
        // The list that is cached is the one of the old folder.
        await this.clearKept();
      });
    } finally {
      if (result !== 'reread') this.switchingVault = false;
    }
    if (result === 'reread') (this.env.reload ?? (() => undefined))();
    return result !== null;
  }

  createVault(name: string, path: string, area: string): Promise<boolean> {
    return this.vaultsState.create(name, path, area);
  }

  revealVault(): Promise<void> {
    return this.vaultsState.reveal();
  }

  /** The folder chosen in the dialog of the system (shown by the hub), or `null`. */
  pickVaultFolder(): Promise<string | null> {
    return this.vaultsState.pick();
  }

  /** A question of the picker of a repository of GitHub, for the hub. */
  postGithub(route: GithubRoute, body: object, signal?: AbortSignal): Promise<unknown> {
    return this.env.hub.github(route, body, signal);
  }

  private nextFor: string | null = null;
  /** The digest of the list the parked tasks were counted for. */
  private waitsFor: string | null = null;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private searchAbort: AbortController | null = null;
  private detailAbort: AbortController | null = null;
  /** The read of the detail under way: the task, and whether it was asked for again meanwhile. */
  private detailRead: { id: string; again: boolean } | null = null;
  private areasRead: Promise<HubAreas> | null = null;
  /** The last question for the areas that was asked: its answer is the one that counts. */
  private areasNewest: Promise<HubAreas> | null = null;
  /** The hub said it read the data classes again, and they are not read here yet: nothing is kept until they are. */
  private classesMoved = false;

  /** The next task, read when the list it belongs to is not the one held. */
  /**
   * What the parked tasks wait for (`waits`, capability `waits`), read when the list it belongs to is not the one held.
   * An engine without it has none, and the overview shows no block of them.
   */
  async loadWaits(): Promise<void> {
    if (!this.can('waits')) return;
    const key = this.snapshot?.digest ?? null;
    if (this.waits !== null && key !== null && this.waitsFor === key) return;
    try {
      this.waits = await this.env.hub.waits();
      this.waitsFor = key;
    } catch {
      // The old one stays.
    }
  }

  /** The parked tasks of the list that wait for `key`: what Bring all back would set to open. */
  parkedFor(key: string): TaskEntry[] {
    return this.tasks.filter((t) => t.status === 'parked' && t.waits_for === key);
  }

  /**
   * Bring back every parked task that waits for `key`: the engine has no operation of its own for it, so it is one
   * `set` with `status: open` per task, each on the version shown (the engine drops the reason with the status). The
   * toast says how many went through and takes them back together.
   */
  async releaseWaits(key: string): Promise<void> {
    const ops = this.parkedFor(key).map((t) => ({
      op: 'set' as const,
      id: t.id,
      patch: { status: 'open' },
      ...(t.etag ? { if_match: t.etag } : {}),
    }));
    if (ops.length === 0) {
      this.say('ok', 'bulk.nothing');
      return;
    }
    await this.write(ops, { onAnswer: this.batchAnswer(ops) });
  }

  /**
   * The categories the next task is asked without: `learning` while learning tasks are hidden and the engine can leave
   * them out (`next_not_category`); else none, and the overview narrows the engine's answer itself, as before.
   */
  get nextWithout(): readonly string[] {
    return this.learningHidden && this.capabilities?.includes('next_not_category') ? WITHOUT_LEARNING : NO_CATEGORIES;
  }

  async loadNext(): Promise<void> {
    const without = this.nextWithout;
    const digest = this.snapshot?.digest ?? null;
    const key = digest === null ? null : `${digest} ${without.join('.')}`;
    if (this.next !== null && key !== null && this.nextFor === key) return;
    try {
      const next = await this.env.hub.next(without);
      // An answer for a question asked before the switch changed is not the one to show.
      if (without !== this.nextWithout) return;
      this.next = next;
      this.nextLeftOut = without;
      this.nextFor = key;
    } catch {
      // The old one stays.
    }
  }

  /** The start view fell back after hello; the history takes it in the entry of the place (`takeFallBack`). */
  #fellBack = false;

  /**
   * The start view this engine cannot show is left for `view`: the place the history recorded is replaced, not followed
   * by a second entry (Back would come to the view that falls back again, and nothing would happen). The view shown is
   * the one remembered, as `setView` remembers the view it went to instead of the one asked for.
   */
  #fallBack(view: View): void {
    this.view = view;
    this.#fellBack = true;
    safe(() => this.env.prefs.setItem('tasks-desktop.view', view));
  }

  /** The view of the start (kept, or of the defaults) is left where this engine cannot show it. */
  #leaveViewsNotThere(): void {
    // A board left open by an older engine would offer what it refuses.
    if (this.view === 'board' && !this.can('reorder')) this.#fallBack('today');
    if (this.view === 'decisions' && !this.can('decisions')) this.#fallBack('today');
    if (this.view === 'done' && !this.can('finished')) this.#fallBack('today');
    if (this.view === 'views' && !this.can('views')) this.#fallBack('today');
    if (this.view === 'tree' && !this.can('projects')) this.#fallBack('today');
    // The history of the statistics where this engine keeps no series: the overview of the same family.
    if (this.view === 'statshistory' && !this.can('history')) this.#fallBack('stats');
  }

  /** Whether the view changed by a fall back of the start since the last call (history.ts asks at each record). */
  takeFallBack(): boolean {
    const fell = this.#fellBack;
    this.#fellBack = false;
    return fell;
  }

  setView(view: View): void {
    // The board writes with `reorder`: an engine without it does not get one.
    if (view === 'board' && !this.can('reorder')) return;
    // The views are the vault's: an engine that keeps none has no tab of them.
    if (view === 'views' && !this.can('views')) return;
    // The history of the statistics where the engine keeps no series (a link, Back or Forward after the start): the
    // overview of the same family, not a statistics without a card. Before the engine has said, `can` lets it through;
    // the start falls back once it has (after hello).
    if (view === 'statshistory' && !this.can('history')) view = 'stats';
    // The project tree and the finished tasks likewise where the engine has not got them: Today, as the start does.
    if ((view === 'tree' && !this.can('projects')) || (view === 'done' && !this.can('finished')) || (view === 'decisions' && !this.can('decisions'))) view = 'today';
    // A finished task looked up for the view left behind opens nothing here: its requests end now.
    if (view !== this.view) this.#finishedAbort?.abort();
    // A window of one task (or of one card of the statistics) becomes a page of views when one is chosen.
    this.solo = false;
    this.statsCard = null;
    this.full = false;
    // the way back from the history belongs to the visit it was opened for: leaving the statistics another way ends it
    if (!isStatsView(view)) this.historyFrom = null;
    // A docked task goes along between the views of the tasks; any other view is not about it.
    if (view !== this.view && !(DOCKED_VIEWS.has(view) && DOCKED_VIEWS.has(this.view))) this.peeking = false;
    this.view = view;
    this.#openedOn = null;
    if (view === 'inbox') this.ensureInboxSelection(true);
    // The board is the built-in view of the tab: its bar makes views, which need the fields of the engine.
    if (view === 'board' && this.phase === 'ready' && this.can('views')) void this.viewsState.loadGroupings();
    if (view === 'views' && this.phase === 'ready') {
      void this.viewsState.loadGroupings();
      // What changed while the tab was not shown is read now (once per state of the vault).
      if (this.viewsBehind()) void this.readViews();
    }
    safe(() => this.env.prefs.setItem('tasks-desktop.view', view));
    if (view === 'today' && this.phase === 'ready') {
      void this.loadNext();
      void this.loadWaits();
    }
  }

  /** The selection stays on the task id; a task that is gone clears it. */
  private keepSelection(): void {
    if (this.selectedId === null) return;
    const task = this.tasks.find((t) => t.id === this.selectedId);
    if (!task) {
      this.selectedId = null;
      this.detail = { state: 'none' };
      // Its float closes with it: the next task chosen with j and k is not opened in one by surprise.
      this.peeking = false;
      // A window of one task whose task is gone (finished there, moved away) shows its view again, for good.
      this.solo = false;
      this.full = false;
      return;
    }
    // The file changed under the open detail: read it again.
    if (this.detail.state === 'ok' && this.detail.doc.task.etag !== task.etag) {
      void this.loadDetail(task.id);
    }
  }

  // ── the text of the tasks ─────────────────────────────────────────────

  /** The words of the filter changed: the list filters at once, the text is searched a moment later. */
  setQuery(text: string): void {
    this.filter = { ...this.filter, query: text };
    this.scheduleTextSearch(text, 0);
  }

  private scheduleTextSearch(text: string, attempt: number): void {
    clearTimeout(this.searchTimer);
    this.searchAbort?.abort();
    const query = text.trim();
    // Two letters are not a search of the text (the title and id filter is).
    if (query.length < 2 || this.phase !== 'ready') {
      this.textSearch = null;
      return;
    }
    const wait = attempt === 0 ? 250 : 1500;
    this.searchTimer = setTimeout(() => void this.runTextSearch(query, attempt), wait);
  }

  private async runTextSearch(query: string, attempt: number): Promise<void> {
    const abort = new AbortController();
    this.searchAbort = abort;
    try {
      const result = await this.env.hub.search(query, abort.signal);
      if (abort.signal.aborted || this.filter.query.trim() !== query) return;
      this.textSearch = { query, result };
      // The hub reads the texts a moment after it starts: ask again.
      if ((result.status === 'building' || result.meetings?.status === 'building') && attempt < 8) this.scheduleTextSearch(query, attempt + 1);
    } catch {
      if (!abort.signal.aborted && this.filter.query.trim() === query) this.textSearch = null;
    }
  }

  // ── selection and detail ──────────────────────────────────────────────

  select(id: string | null): void {
    this.selectedId = id;
    // a task chosen by hand is the person's place: a task a link waits to open does not take it over later
    if (id !== null && this.#awaitedRoute !== null && id !== this.#awaitedRoute) this.awaitOpen(null);
    if (id === null) {
      // A window of one task that lets go of its task is a page of views again: the next task chosen there opens in a
      // float over its view, not alone in place of it.
      this.solo = false;
      this.full = false;
      this.detailAbort?.abort();
      this.detailRead = null;
      this.detail = { state: 'none' };
      return;
    }
    void this.loadDetail(id);
  }

  moveSelection(delta: number): void {
    const id = moveSelection(this.listed, this.selectedId, delta);
    if (id !== null && id !== this.selectedId) this.select(id);
  }

  /** The tasks the inbox view shows: those that lack a priority, an effort or a written actor. */
  get inbox(): TaskEntry[] {
    return inboxOf(this.shown);
  }

  moveSelectionInbox(delta: number): void {
    const id = moveSelection(this.inbox, this.selectedId, delta);
    if (id !== null && id !== this.selectedId) this.select(id);
  }

  /**
   * A key of the inbox: write the field it names on the selected task. Nothing is sent while another write is under
   * way, or for a key that names nothing. When the task is sorted by it and leaves the inbox, the selection stays
   * at the same place, on the task that took its row.
   */
  async triage(key: string, shift: boolean): Promise<void> {
    const choice = triageKey(key, shift);
    const id = this.selectedId;
    if (!choice || id === null || this.phase !== 'ready') return;
    if (this.refusedWhileSaving()) return;
    const before = this.inbox;
    const at = before.findIndex((t) => t.id === id);
    if (at === -1) return;
    await this.setField(id, choice.field, choice.value);
    const after = this.inbox;
    // Only when the person is still on that task: a click or a j made during the write is theirs.
    if (this.selectedId === id && !after.some((t) => t.id === id)) {
      this.select(after[Math.min(at, after.length - 1)]?.id ?? null);
    }
  }

  /**
   * Put the selection on a row of the inbox when it is on a task that left it (sorted elsewhere, in Neovim), and, when
   * the view is entered (`entering`), also when it is on none. A selection of none that the person made (Escape) is
   * left alone by a later change of the rows. Not while a write is under way: `triage` knows where the selection goes.
   */
  ensureInboxSelection(entering = false): void {
    if (this.saving) return;
    const rows = this.inbox;
    if (rows.length === 0) return;
    const gone = this.selectedId !== null && !rows.some((t) => t.id === this.selectedId);
    if (gone || (entering && this.selectedId === null)) this.select(rows[0]?.id ?? null);
  }

  private async loadDetail(id: string): Promise<void> {
    // Keep what is shown while the same task is read again.
    if (!(this.detail.state === 'ok' && this.detail.id === id)) {
      this.detail = { state: 'loading', id };
    }
    // The same task is being read (a write and its event each ask again): its request is not dropped. Its answer is
    // read once more only when it is older than the list read meanwhile (another etag). A dropped request costs its
    // connection, and a write asked for the detail twice (CI: ERR_NO_BUFFER_SPACE on the Windows runner).
    const reading = this.detailRead;
    if (reading?.id === id) {
      reading.again = true;
      return;
    }
    // Each task is a Neovim process of the hub. A task that was passed on the
    // way (j j j j) is not read: its request is dropped, and so is its read.
    this.detailAbort?.abort();
    const abort = new AbortController();
    this.detailAbort = abort;
    const read = { id, again: false };
    this.detailRead = read;
    let extra = false;
    try {
      do {
        read.again = false;
        try {
          const doc = await this.env.hub.task(id, abort.signal);
          if (this.selectedId === id) this.detail = { state: 'ok', id, doc };
          const listed = this.tasks.find((t) => t.id === id)?.etag;
          if (read.again && listed === doc.task.etag) read.again = false;
          // The list changed while the first read was on its way (nobody asks again for a detail that is still
          // loading): one read more, not a loop (the list may also be the older of the two).
          else if (!read.again && !extra && listed !== undefined && listed !== doc.task.etag) {
            read.again = true;
            extra = true;
          }
        } catch {
          if (!abort.signal.aborted && this.selectedId === id) {
            this.detail = { state: 'failed', id };
          }
        }
      } while (read.again && !abort.signal.aborted && this.selectedId === id);
    } finally {
      if (this.detailRead === read) this.detailRead = null;
      if (this.detailAbort === abort) this.detailAbort = null;
    }
  }

  // ── events ────────────────────────────────────────────────────────────

  /** Ask for a scan: the window got the focus back. */
  async focused(): Promise<void> {
    // A page that stood open over midnight: a reminder may be due since.
    this.today = localToday(new Date(this.env.now()));
    // A PC that slept: what came due meanwhile is told now, not at the next beat of the clock.
    this.tellDueReminders();
    // The CI state of a finished task changes in the Backlog, which moves no revision: asked again here, when shown.
    if (this.ciOpen !== null) void this.readCiOpen();
    // A window the hub refused a stream (too many windows) tries again now, not at the end of its backoff: the window
    // that was closed to make room is often what gave this one the focus.
    if (this.streamsFull) this.#wakeStream?.();
    // A page that lost its hub asks at once, not at the end of its wait.
    this.#wakeWatch?.();
    this.#wakeRun?.();
    // A page that outlived its hub: the tab the new start opened may hand over its session now.
    if (this.hubState === 'replaced') void this.askForNewSession();
    // Not before the hub has confirmed the session: a page on the cached list holds the token already.
    if (this.phase !== 'ready' || !this.sessionHeld) return;
    // hub-desktop can switch the start at login too (the tile, in another window): the Options menu shows what is true now.
    // At most every AUTOSTART_EVERY_MS: each read runs the login entries of the machine through the hub.
    if (this.autostart !== null && this.env.now() - this.#autostartReadAt >= AUTOSTART_EVERY_MS) {
      void this.readAutostart();
    }
    void this.claimsFresh.beat(true);
    // The settings file may have been edited by hand meanwhile.
    if (this.keepRunning !== null) void this.readKeepRunning();
    // ai-desktop may have been installed or started meanwhile: one file read in the hub, no request to another app.
    if (this.env.mode !== 'web') void this.readAiDesktop();
    try {
      await this.env.hub.rescan();
    } catch {
      // A hub that is gone shows itself through the stream.
    }
    await this.refresh();
  }

  /**
   * The hub refused this window a live connection because the session holds as many as it allows (`429`, its
   * `too_many_streams`: four per session). The windows a task was detached into share the session of the tab, so the
   * fifth window of a tab lands here. It is told in the bar; the window is read again when it gets the focus, and the
   * stream is tried again (backing off up to half a minute, at once when the window gets the focus) until another window
   * lets go of one.
   */
  streamsFull = $state(false);
  /** Ends the wait of the stream before its next try (`focused`). */
  #wakeStream: (() => void) | null = null;

  /** The wait of the stream between two tries: the backoff, or less when the window is woken. */
  private streamSleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const wake = (): void => {
        if (this.#wakeStream === wake) this.#wakeStream = null;
        resolve();
      };
      this.#wakeStream = wake;
      void this.env.sleep(ms).then(wake);
    });
  }

  private followStream(): Promise<void> {
    this.#streamPaused = false;
    const fetchFn: typeof fetch = (input, init) =>
      this.env.fetchFn(input, init).then(
        (response) => {
          this.streamsFull = response.status === 429;
          return response;
        },
        (error: unknown) => {
          this.streamsFull = false;
          throw error;
        },
      );
    return this.stream.follow({
      fetchFn,
      url: () => this.env.hub.url('/api/tasks/events'),
      bearer: () => this.env.hub.bearer,
      hasToken: () => this.env.hub.hasToken && !this.#streamPaused,
      sleep: async (ms) => {
        // The stream broke: said at once when no hub answers, and asked again right before the next try.
        void this.watchHub();
        await this.streamSleep(ms);
        await this.beforeStreamRetry();
      },
      // What happened while the stream was down.
      onOpen: () => {
        void this.refresh();
        // The first stream of the page: what is shown was read a moment ago.
        if (this.#streamOpened) this.timeTick++;
        this.#streamOpened = true;
        void this.vaultSyncState.read();
      },
      onMessage: (m) => this.onMessage(m),
      onLost: () => this.lostSession(),
      // The windows a task was detached into share the session of the tab, and with it this one stream.
      share: () => browserStreamShare(this.env.hub.bearer),
    });
  }

  private onMessage(message: SseMessage): void {
    if (message.event === 'tasks' || message.event === 'resync') {
      // A resync (the web page read its folder again) may be a change the snapshot does not hold: a checklist.
      if (message.event === 'resync') {
        this.outsideTick++;
        this.timeTick++;
      }
      void this.refresh();
      return;
    }
    if (message.event === 'finished') {
      // The finished tasks, and the checklists: what the snapshot does not hold changed on disk.
      this.finishedTick++;
      this.outsideTick++;
      return;
    }
    if (message.event === 'time') {
      this.timeTick++;
      return;
    }
    if (message.event === 'classes') {
      // What the cache and the exports rest on may be out of date: the classes are asked again with the list.
      this.classesMoved = true;
      // A question under way was asked before the change: it is not joined, and its answer does not count.
      this.areasRead = null;
      this.areasNewest = null;
      void this.refresh();
      return;
    }
    if (message.event === 'vault_sync') {
      // The hub looked at the server of the vault again.
      void this.vaultSyncState.read();
      return;
    }
    if (message.event === 'status') {
      // The status of the hub changed after the page read it (no area in the vault, found once the hub served).
      void this.readStatusAgain();
      return;
    }
    if (message.event === 'hello') {
      // Where the stream stands: a different revision than ours is a change
      // that came between our read and the stream.
      try {
        const doc = JSON.parse(message.data) as { rev?: string | null; marker?: unknown };
        this.marker = parseMarker(doc.marker) ?? this.marker;
        if (doc.rev && this.snapshot?.rev && doc.rev !== this.snapshot.rev) void this.refresh();
      } catch {
        void this.refresh();
      }
    }
  }
}

/** A refusal of the plan wizard's dry run: the engine's words, and the phase it names when a phase was the reason. */
function refusedPlan(error: { message?: string; details?: unknown } | undefined): PlanPreview {
  const phase = badPhaseOf(error?.details);
  return { kind: 'refused', message: error?.message ?? '', ...(phase ? { phase } : {}) };
}
