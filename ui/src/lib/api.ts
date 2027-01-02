// The hub's routes, as typed calls. Only the shapes the UI needs.

import { parseEngineVars, type EngineVars } from './engineVars';
import type { Cloud, CloudChange, CloudEntry } from './cloud';
import { FolderRefused, parseReading, refusedFolder, type LinkPlace, type OpenedLink, type Reading, type Viewer } from './reading';
import { parseHubControl, RESTART_ENGINE, type HubControl } from './hubControl';
import { parseTimeFeed, type TimeFeedOrder, type TimeFeedState } from './timeFeed';
import { parseCalendarEvents, parseCalendars, type CalendarOrder, type CalendarsState, type ForeignRead } from './foreignCalendars';
import { calendarQuery, parseTimeExport, type TimeCalendar, type TimeExportOrder, type TimeExportState } from './timeExport';
import { parseMailAccount, type AccountSettings, type MailAccount } from './mailAccount';
import type {
  Activity,
  Areas,
  Check,
  ChecklistDocument,
  Checklists,
  Ci,
  CodePlaceResolved,
  CodePlacesDocument,
  Competences,
  Decisions,
  ContactDocument,
  Contacts,
  ContactsExport,
  DonePreview,
  Estimate,
  Finished,
  Groupings,
  History,
  Machines,
  LearnEvidence,
  LearnQuestions,
  LearnHistory,
  LearnNext,
  LearnNotes,
  LevelsSpec,
  Links,
  MeetingDocument,
  MeetingParse,
  Meetings,
  NamedLists,
  Next,
  Order,
  List,
  Chapter,
  ChaptersDocument,
  PathDocument,
  TaskTree,
  Paths,
  PlanCompare,
  PlanFor,
  PlanHistory,
  ReleaseState,
  ClaimsRefresh,
  ReportDocument,
  ReportNamedByDocument,
  Reports,
  Result,
  RuleDocument,
  Snapshot,
  TaskDocument,
  TimeEntries,
  TimeByPath,
  Milestones,
  MilestoneDocument,
  TimeStats,
  TimeTypes,
  Views,
  Waits,
  WorkOrder,
} from './contract';
import type { TimeEntryInput } from './timeEntries';
import type { SumsQuery } from './areaSums';
import type { ViewForm } from './views';
import { parseRepos, parseSuggestions, type HubRepos, type RepoGroup } from './repos';
import { parseIntentAnswer, type IntentAnswer } from './intent';
import { parseRemindersMail, type RemindersMail } from './reminders';
import { parseRepoStatus, type RepoStatus } from './repoStatus';
import { parseVaultSync, type VaultSync } from './vaultSync';
import type { About } from './about';
import { parseMarker } from './marker';
import type { GithubHub } from 'appkit-ui/github';
import { ApiError, failure, HubClient, offersLocal, textOf, type Hello, type SnapshotResult as KitSnapshotResult } from 'appkit-ui/client';

// The transport (the bearer token, the refusal, the pairing code, hello, the snapshot with its tag, rescan) is the
// kit's; this file is the routes of the tasks.
export { ApiError, offersLocal, type Hello };

/**
 * What `activity` is asked for: an area (or group), the days of the window (both included), and per day, per week or
 * the working sessions (capability `activity_sessions`) with the longest pause inside one, in minutes.
 */
export interface ActivityQuery {
  area?: string;
  since?: string;
  until?: string;
  by?: 'day' | 'week' | 'session';
  gap?: number;
  /** The commits of the vault per row and in the sum too (capability `activity_commits`; by session they come anyway). */
  commits?: 1;
  /**
   * By session, without an area: the commit times of the repos of the tiles go with the question (capability
   * `activity_extra_commits`); the answer says in `repo_commits.cut` whether commits are missing.
   */
  repos?: 1;
  /** With `repos`: the repos the person left out, their ids with dots between them. */
  out?: string;
  /** Only the finished tasks of these machines are counted; not with `by=session` (capability `machines`). */
  machine?: readonly string[];
}

/** What `finished` is asked for: the days, an area or a plan, a page, and the CI states (capability `finished_ci`). */
export interface FinishedQuery {
  area?: string;
  plan?: string;
  since?: string;
  until?: string;
  /**
   * Which day `since`..`until` look at: `done` (the engine's default), `created` (capability `finished_window`), or
   * `start`, `due`, `updated`, `remind`, `started` (capability `finished_window_dates`).
   */
  window?: 'done' | 'created' | 'start' | 'due' | 'updated' | 'remind' | 'started';
  limit?: number;
  offset?: number;
  /** The CI states of the commits to keep; `none` for a task without one. */
  ci?: readonly (Ci | 'none')[];
  /** The tasks that count for one of these machines (`none`: those that name none; capability `machines`). */
  machine?: readonly string[];
}

/** One operation of a write. The engine checks the rules; the form is the page's. */
export type Op =
  | { op: 'set'; id: string; patch: Record<string, unknown>; if_match?: string }
  | { op: 'new'; area: string; title: string; fields?: Record<string, unknown>; body?: string }
  /** `basis` `work_order` with its `area` (capability `reorder_area`): the place is one of that area's working order. */
  | { op: 'reorder'; id: string; after?: string; before?: string; group?: string; basis?: 'plan' | 'work_order'; area?: string; if_match?: string }
  | { op: 'done'; id: string; confirm: string; remind?: string }
  | { op: 'reopen'; id: string; status?: string; if_match?: string }
  /** A reservation under a name (capability `claims`): kept in `.claims/` of the vault, never in the task file. */
  /** `renew`: only an own claim that still holds; it then ends the engine's default time (four hours) from now. */
  | { op: 'claim'; id: string; by: string; renew?: true }
  | { op: 'release'; id: string; by: string }
  /** Answer a decision of a session (capability `decisions`); `if_match` is required, there is no inverse. */
  | { op: 'decision_answer'; id: string; choice: { ok: true } | { option: number; text?: string } | { other: string }; follow?: string; if_match: string }
  /** A step of a task, or an item of a meeting's agenda (`section` `followups`: of its follow-ups). */
  | { op: 'tick_step'; id: string; n: number; done?: boolean; section?: 'agenda' | 'followups'; if_match?: string }
  /** Tick option `option` of a question (by its key), or take the answer back with `clear`. */
  | { op: 'answer'; id: string; question: string; option?: number; clear?: boolean; if_match?: string }
  | { op: 'append_note'; id: string; text: string; if_match?: string }
  | { op: 'add_steps'; id: string; steps: string[]; if_match?: string }
  | { op: 'set_body'; id: string; body: string; if_match?: string }
  /** One `## ` section of a task, open or finished: replaced, or added at the end (a review, a prepared decision). */
  | { op: 'set_section'; id: string; heading: string; text: string; if_match?: string }
  | { op: 'move_area'; id: string; to_area: string; if_match?: string }
  /** A saved view: `area` alone makes a new one, `id` replaces that one (on the version read). */
  | { op: 'view_save'; id?: string; area?: string; view: ViewForm; if_match?: string }
  /** Only on the version read: the engine refuses a delete without it. */
  | { op: 'view_delete'; id: string; if_match: string }
  /** The image on the clipboard of the hub's machine, or its newest screenshot, becomes an asset of the task. */
  | { op: 'attach'; id: string; from: 'clipboard' | 'latest'; name?: string }
  | {
      op: 'plan_new';
      area: string;
      title: string;
      areas?: string[];
      target?: string;
      phases?: string[];
      gate?: string;
      status?: string;
      summary?: string;
      slug?: string;
      /** Web addresses (http/https, capability `plan_links`). */
      links?: string[];
      /** The project the plan belongs to, and its stage there (capability `projects`). */
      project?: string;
      phase?: string;
    }
  /** A project file under `ROADMAP/projects/` (capability `project_new`). */
  | {
      op: 'project_new';
      area: string;
      title: string;
      areas?: string[];
      target?: string;
      phases?: string[];
      gate?: string;
      status?: string;
      summary?: string;
      slug?: string;
      links?: string[];
      /** `learning`: a curriculum of learning paths (`## Lernpfade` with the generated overview block of its paths). */
      template?: 'learning';
    }
  /** A milestone `<area>/ROADMAP/milestones/<slug>.md` (capability `milestone_new`); the engine judges its members. */
  | {
      op: 'milestone_new';
      area: string;
      title: string;
      due?: string;
      includes?: string[];
      close?: 'auto' | 'manual';
      status?: 'planning' | 'doing' | 'parked';
      summary?: string;
    }
  /** The head of a milestone; `null` removes a key, `status: done` reaches it by hand (capability `milestone_set`). */
  | { op: 'milestone_set'; id: string; patch: Record<string, unknown>; if_match?: string }
  /** The frontmatter of an open plan or project file; `null` removes a key (capabilities `plan_set`, `project_set`). */
  | { op: 'plan_set' | 'project_set'; id: string; patch: Record<string, unknown>; if_match?: string }
  /**
   * The head of an open learning path (capability `path_set`): `title`, `status`, `project`, `areas`, `links`, `icon`,
   * `cover`, `tags`; `null` removes a key. The engine judges the change and answers an `inverse`.
   */
  | { op: 'path_set'; id: string; patch: Record<string, unknown>; if_match?: string }
  /**
   * A whole learning path made of the text of a draft (capability `path_from_draft`): the engine checks it as `check`
   * checks a path and writes it only when nothing is wrong; a draft with findings is an answer (`outcome: 'blocked'`),
   * not an error. A dry run is the probe. `text` is at most `PATH_DRAFT_MAX` characters.
   */
  | { op: 'path_from_draft'; area: string; text: string; slug?: string }
  /** Finish a plan or a project by hand (capabilities `plan_close`, `project_close`); refused while something holds it open. */
  | { op: 'plan_close' | 'project_close'; id: string }
  /**
   * One learning point of a path (`point`: its key or `#<index>`): its state with the reason, or its note (capability
   * `node_note`), or the `Ergebnis` of its exercise block (`result`, capability `node_result`; with `state` in one call,
   * not together with `note`), on the version read. The engine judges all of it.
   */
  | {
      op: 'node_set';
      id: string;
      point: string;
      state?: 'open' | 'learned' | 'seen' | 'dropped' | 'blocked';
      reason?: string;
      note?: string;
      result?: string;
      /** The point's own XP `{xp=N}` (capability `xp`); `xp_clear` removes them. */
      xp?: number;
      xp_clear?: true;
      /** Closing a point on or under `{safety}` (capability `path_marks`): the person confirmed it. */
      ack?: true;
      if_match?: string;
    }
  /** The reward of a level of a path (`level`: its number or `done`) granted or not (capability `path_reward`). */
  | { op: 'path_reward'; id: string; level: string; given: boolean; if_match?: string }
  /** The levels of a path written as a whole, its `## Level` section (capability `path_levels`); the engine judges them. */
  | { op: 'path_levels'; id: string; levels: LevelsSpec; if_match?: string }
  /** Questions added to `## Selbstcheck` of a path, or taken out again (capability `path_questions`): one of the two. */
  | { op: 'path_questions'; id: string; add?: string[]; remove?: string[]; if_match?: string }
  /**
   * Whether the question `key` of a self check was known (capability `learn_questions`); again on the same day replaces
   * the answer. The path itself is not written.
   */
  | { op: 'question_answer'; id: string; key: string; known: boolean }
  /**
   * The XP of several points (by their key or `#<index>`) and the rewards of levels (by their number or `done`) of a path in
   * one write, all or nothing (capability `path_xp`); `''` takes a value away.
   */
  | { op: 'path_xp'; id: string; points?: Record<string, number | ''>; rewards?: Record<string, string>; if_match?: string }
  /**
   * The chapters of a recording of an item written as a whole (capability `chapters`), on the version of the chapters file
   * that was read; an empty list takes the file away. The engine judges them.
   */
  | { op: 'chapters_set'; id: string; asset: string; chapters: { list: Chapter[] }; if_match?: string }
  /** A learning point of a path (or of a task's `## Lernpunkte`) made a task of its own, and taken back. */
  | { op: 'promote'; container: string; point: string; if_match?: string }
  | { op: 'unpromote'; container: string; point: string; id?: string; if_match?: string }
  /**
   * A meeting file `<area>/MEETINGS/<slug>.md` (capability `meeting_ops`); `fields` are its frontmatter keys. `prep`
   * (capability `meeting_prep`): a preparation task due the day before, which the meeting names in `tasks:`.
   */
  | {
      op: 'meeting_new';
      area: string;
      title: string;
      fields?: Record<string, unknown>;
      body?: string;
      slug?: string;
      lang?: 'de' | 'en';
      prep?: boolean;
      prep_title?: string;
    }
  /** The frontmatter of a meeting (`null` removes a key); `status` between `planned` and `cancelled`, `done` back. */
  | { op: 'meeting_set'; id: string; patch: Record<string, unknown>; if_match?: string }
  /** Mark a meeting done, with or without a result (`## Ergebnis`). */
  | { op: 'meeting_close'; id: string; result?: string; if_match?: string }
  /** Tick (or untick) a participant of `## Teilnehmer`: present. */
  | { op: 'meeting_attend'; id: string; n?: number; name?: string; present?: boolean; if_match?: string }
  /**
   * One line of the minutes (`## Protokoll`, with its time); a task, a decision or a question also into its section. An
   * append, never a rewrite of the body: sent without `if_match`, so two devices writing at once lose nothing.
   */
  | {
      op: 'meeting_capture';
      id: string;
      entry: { kind: 'text' | 'task' | 'decision' | 'question' | 'board' | 'photo' | 'audio'; text?: string; asset?: string; at?: string };
      if_match?: string;
    }
  /** Tasks made of the follow-ups: line `n`, else every line that names no task yet; each id is written behind its line. */
  | { op: 'meeting_followups'; id: string; n?: number; area?: string }
  /**
   * A contact file `<area>/CONTACTS/<slug>.md` (capability `contacts`); `fields` are its frontmatter keys. The inverse of
   * a `contact_delete` names it by `id` (area and slug in one word) and brings the fields and the text back.
   */
  | { op: 'contact_new'; area?: string; id?: string; name: string; fields?: Record<string, unknown>; body?: string; slug?: string; lang?: 'de' | 'en' }
  /** The frontmatter of a contact (`null` removes a key, not `name`). */
  | { op: 'contact_set'; id: string; patch: Record<string, unknown>; if_match?: string }
  | { op: 'contact_delete'; id: string; if_match?: string }
  /**
   * Contacts made of the text of a vCard or CSV file the person picked (capability `contacts_import`): the entry carries
   * the `report` (made, duplicates with the holder's id, refused, problems, messages); a dry run is the preview. A
   * duplicate is never imported and never overwrites. No inverse.
   */
  | { op: 'contacts_import'; area: string; text: string; as: 'vcf' | 'csv'; delimiter?: ',' | ';' | 'tab'; lang?: 'de' | 'en' }
  /**
   * The calendar entries that are no meetings (capability `time_ops`): one file per day `<area>/TIME/<date>.md`, an entry
   * `<area>/<date>#<n>`, changed on the version of its day file (`if_match`, `""`: the day has no file yet). `time_add`
   * names the day by `area` and `date` or by `id` (as its inverse does). `time_import` takes a `time-blocks/1` document
   * of another program by key; a dry run is the preview.
   */
  | { op: 'time_add'; area?: string; date?: string; id?: string; entry: TimeEntryInput; calendar?: 'study'; tz?: string; if_match?: string }
  | { op: 'time_set'; id: string; patch: Partial<Record<keyof TimeEntryInput, unknown>>; if_match?: string }
  | { op: 'time_remove'; id: string; previous?: { n: number; patch: Record<string, unknown> }; if_match?: string }
  /**
   * A file taken off a calendar or study entry (capability `time_detach`): by `name` in the folder of its `kind`
   * (default `screenshot`). The day file stays; the entry keeps its stable key. Attaching one goes the other way,
   * through the upload route (`api.upload`), which carries the file. No inverse.
   */
  | { op: 'time_detach'; id: string; name: string; kind?: 'video' | 'image' | 'screenshot' | 'audio' | 'board' | 'transcript' | 'badge'; if_match?: string }
  /**
   * A line of the log (capability `time_log`): begins an entry at a time of the day and ends the one that runs there; the
   * time stands at the start of `text` or in `at`. With `time_log_entry` it takes `end`, and the answer says in `logged`
   * what was begun and ended, a dry run what would be.
   */
  | { op: 'time_log'; area: string; date: string; text?: string; at?: string; end?: string; type?: string; title?: string; tags?: string[]; if_match?: string }
  | { op: 'time_import'; area: string; doc: Record<string, unknown> }
  /**
   * The types and categories of the vault itself (`time-types.json`, capability `time_types_edit`), on the version of the file
   * that was read (`if_match`, `""`: there is none yet): `id` is the name, a name that is not there makes a new one. A
   * dry run says in `affected` which entries count otherwise afterwards.
   */
  | { op: 'time_type_set' | 'time_category_set'; id: string; patch: Record<string, unknown>; if_match: string }
  | { op: 'time_type_remove' | 'time_category_remove'; id: string; if_match: string }
  /**
   * The checklists (capability `checklists`): a list is a folder `_list-<slug>/` of the vault, an entry a file in it
   * (`_list-<list>/<slug>`). A `#word` of an entry's title is a tag (the engine takes it out of the title). The inverses
   * of the deletes name the list or entry by `id` and bring `created` (and `done`) back in `fields`.
   */
  | { op: 'checklist_new'; title: string; id?: string; fields?: { created?: string } }
  | { op: 'checklist_set'; id: string; title: string; if_match?: string }
  | { op: 'checklist_delete'; id: string }
  | { op: 'entry_add'; list?: string; id?: string; title: string; tags?: string[]; body?: string; fields?: { created?: string; done?: string; rank?: number; favorite?: boolean; parent?: string } }
  /** `favorite` pins the entry on top of its list and takes it back (capability `entry_favorite`). */
  /** `parent`: the id of an entry of the same list it goes under, '' for the top (capability `entry_nest`). */
  | { op: 'entry_set'; id: string; title?: string; done?: boolean; done_on?: string; tags?: string[]; body?: string; favorite?: boolean; parent?: string; if_match?: string }
  | { op: 'entry_delete'; id: string; if_match?: string }
  /** The entry right before or right after another entry of its list (capability `entry_order`); the engine sets the rank. */
  | { op: 'entry_move'; id: string; before: string; after?: never; if_match?: string }
  | { op: 'entry_move'; id: string; after: string; before?: never; if_match?: string }
  /** The entry with its attachments into another list (capability `entry_relist`); `fields.rank` is the way back's. */
  | { op: 'entry_relist'; id: string; list: string; fields?: { rank?: number }; if_match?: string }
  /**
   * The entry made a task of `area`, with its title, text, tags and attachments; the entry is gone (no inverse). An entry
   * with entries below it needs `children` (capability `entry_children`): `take` puts them into the task as points,
   * `keep` leaves them in the list one level up.
   */
  | { op: 'entry_promote'; id: string; area: string; if_match?: string; lang?: 'de' | 'en'; children?: 'take' | 'keep' }
  /** Point `item` (1-based, `points` of the entry) of its text made an entry nested under it (capability `entry_children`). */
  | { op: 'entry_from_item'; id: string; item: number; if_match?: string }
  /** The entry put back into its parent's text as a point, at place `at` (default the last); it is gone (`entry_children`). */
  | { op: 'entry_to_item'; id: string; at?: number; if_match?: string };

/** The other vaults of the hub and their areas (`promote_targets`); a vault that cannot be read has `error`, no areas. */
export interface PromoteTargets {
  /** `access: 'prompt'` (web variant): a folder the browser wants to be asked for again before its areas are read. */
  vaults: { name: string; label: string; areas?: string[]; error?: string; access?: 'prompt' }[];
}

/**
 * What came of an entry made a task of another vault: the task made (`done`), or the task made and a later step
 * failed (`step`; `entryGone`: the entry could not be made again, the task holds all of it).
 */
export type PromoteAcross =
  | { done: true; task: string; moved: number; vault: string }
  | { done: false; task: string; vault: string; step: string; entryGone: boolean; message: string };

/** The vaults the hub can read, and the one it reads. A folder is shown by its last part only. */
export interface VaultList {
  active: string;
  vaults: { name: string; label: string; main: boolean }[];
}

/** The most characters of a draft the engine takes (`payload_too_large` above it). */
export const PATH_DRAFT_MAX = 100000;

export interface OpsRequest {
  client_op_id: string;
  dry_run?: boolean;
  ops: Op[];
}

/** One area as `GET /api/tasks/areas` tells it, with the class it is shown with. */
/** The check job of the hub: nothing yet, running, done with the engine's document, or failed in words. */
export type CheckJobState =
  | { state: 'idle' }
  | { state: 'running'; id: number }
  | { state: 'done'; id: number; result: Check }
  | { state: 'failed'; id: number; error: { code: string; message: string } };

/** ai-desktop on this machine, as the hub finds it (`GET /api/tasks/ai_desktop`). */
export interface AiDesktop {
  /** Installed on this machine (it may not be running). */
  installed: boolean;
  /** Its hub runs now. */
  running: boolean;
  /** Its loopback port while it runs: the dashboard of a job is `http://127.0.0.1:<port>/#job=<id>`. */
  port?: number | null;
}

/** One place in code a task names, as the hub reads it (`GET /api/tasks/docmap`): never a path of the machine. */
export interface DocmapPlace {
  /** `<file>:<lines>`, relative to the repo. */
  label: string;
  /** The folder name of the repo among the tiles of this device. */
  repo: string | null;
  /** The hub can open it: the repo is a tile and holds the file, and docmap-desktop or the page of the repo is there. */
  ok: boolean;
  /** How it opens: `app` starts docmap-desktop at the place, `page` opens the generated page of the repo in the browser
   *  (without docmap-desktop). Set when `ok`. */
  way?: 'app' | 'page';
  why?: string;
}

/** The places of a task and whether docmap-desktop is on this machine (a place may open without it, see `way`). */
export interface DocmapPlaces {
  found: boolean;
  places: DocmapPlace[];
}

/** A task handed to an agent: the job ai-desktop made of it (`POST /api/tasks/agent`). */
/** A file of a repository a task names (`agent_files`): it may go to a local model, or `why` it may not. */
export interface AgentFile {
  repo: string;
  file: string;
  ok: boolean;
  bytes?: number;
  sha256?: string;
  why?: string;
}
export interface AgentFiles {
  files: AgentFile[];
  /** The models of ai-desktop that run on this machine; nothing else is offered. */
  models: { id: string; name: string }[];
  models_error?: string;
}
/** Where a hand-over with files stands. `left`: the job could not be put away in ai-desktop. */
export type AgentCodeState =
  | { status: 'running' }
  | { status: 'done'; answer: string; cut: boolean; left: boolean }
  | { status: 'failed'; error: string; left: boolean };

export interface AgentJob {
  job_id: string;
  /** `prefilled`, `running` or `needs_confirmation` (a private area on a model that is not local). */
  status: string;
  private: boolean;
  note?: string;
  /** The loopback port of ai-desktop, for its dashboard at the job (`http://127.0.0.1:<port>/#job=<id>`). */
  port: number;
}

/** A browser tab opened at the click, before the answer: it goes to the dashboard of ai-desktop, or closes again. */
export interface AgentTab {
  go(url: string): void;
  close(): void;
}

export type { DraftChoices, DraftJob, DraftState } from './suggestFields';
import type { SplitJob, SplitState } from './split';
import type { BadgeJobState } from './pathBadge';
import type { PathJobState } from './pathJob';
import type { QuestionsText } from './pathQuestions';
import type { XpText } from './pathXp';

/** The question of `contacts_export` (the route's query): `bom` and `raw` are `1` or absent, the delimiter a word. */
export interface ContactsExportQuery {
  format: 'vcf' | 'csv';
  area?: string;
  tag?: string;
  org?: string;
  version?: '3' | '4';
  delimiter?: 'comma' | 'semicolon' | 'tab';
  bom?: 1;
  raw?: 1;
}
import type { DraftJob, DraftState } from './suggestFields';
import type { AnswerKind, AnswerState } from './agentAnswer';

/** What a job asks of the agent (`kind` of ai-desktop's `POST /jobs`). */
export type AgentKind = 'handoff' | 'review-done' | 'prepare-decision';

export interface HubArea {
  name: string;
  data_class: 'public' | 'internal' | 'private' | 'unclassified';
  open?: number;
}

export interface HubAreas {
  areas: HubArea[];
  unclassified: string[];
  private: string[];
}

/** A piece of a task's text around a match; `marks` are `[start, end)` in UTF-16 units of `text`. */
export interface SearchSnippet {
  text: string;
  marks: [number, number][];
  more_before: boolean;
  more_after: boolean;
}

export interface SearchHit {
  id: string;
  score: number;
  snippet: SearchSnippet;
}

export interface SearchResult {
  /** `building`: the hub has not read the texts yet; `failed`: it could not. */
  status: 'ready' | 'building' | 'failed';
  indexed: number;
  /** The texts did not all fit: some tasks are not searched. */
  partial?: boolean;
  total: number;
  hits: SearchHit[];
  /** The meetings that hold the words; missing: an engine that does not hand over their text (`meeting_bodies`). */
  meetings?: {
    status: 'ready' | 'building' | 'failed';
    partial?: boolean;
    total: number;
    hits: MeetingHit[];
  };
}

/** A meeting whose text (or, from the hub, transcript) holds the words. */
export interface MeetingHit extends SearchHit {
  title: string;
  date?: string;
}

export type SnapshotResult = KitSnapshotResult<Snapshot>;

/** A board to save: its container, its name, the version it was drawn on, its file and its preview as text. */
export interface BoardRequest {
  id: string;
  name: string;
  if_match?: string;
  ink: string;
  svg: string;
}

/** What `board_save` answered (an entry of `tasks.result`); a conflict names a free name in `details.suggestion`. */
export interface BoardSaved {
  ok: boolean;
  asset?: string;
  preview?: string;
  etag?: string;
  created?: boolean;
  error?: { code: string; message?: string; details?: { suggestion?: string } };
}

/** The run of the test sheets of a task. Exit codes of `testing sheets run`: 0 green, 1 red, 2 refused, 3 not reached. */
export interface SheetRunState {
  state: 'idle' | 'running' | 'done' | 'failed';
  id?: string;
  code?: number | null;
  lines?: string[];
  message?: string;
}

/** The check over all vaults: one line for each vault. */
export interface CheckAll {
  state: 'idle' | 'running' | 'done';
  vaults: {
    name: string;
    state: 'waiting' | 'running' | 'done' | 'failed';
    ok?: boolean;
    errors?: number;
    warnings?: number;
    tasks?: number;
    total?: number;
    message?: string;
    findings?: { severity?: string; id?: string; file?: string; message?: string }[];
  }[];
}

/** What the page of the first start offers about the installation of the program. */
export type InstallOffer = 'install' | 'replace' | 'installed' | 'declined';
const INSTALL_OFFERS: InstallOffer[] = ['install', 'replace', 'installed', 'declined'];

/** The example of `setup` as the page shows it: plain names of areas and a count, or `null`. */
export function exampleOf(value: unknown): { areas: string[]; files: number } | null {
  if (typeof value !== 'object' || value === null) return null;
  const doc = value as Record<string, unknown>;
  const areas = Array.isArray(doc['areas']) ? doc['areas'].filter((a): a is string => typeof a === 'string' && a !== '' && a.length <= 128).slice(0, 20) : [];
  const files = doc['files'];
  if (areas.length === 0 || typeof files !== 'number' || !Number.isInteger(files) || files < 1) return null;
  return { areas, files };
}

/** What the page of the first start shows (`GET /api/tasks/setup`). */
export interface SetupInfo {
  /** The short code of what stops the engine; `null`: nothing. */
  problem: string | null;
  /** `null`: the hub cannot say. */
  install: InstallOffer | null;
  /** The hub can show a dialog for the program of Neovim. */
  pickProgram: boolean;
  /** The file name of that program on the machine of the hub (`nvim.exe`). */
  program: string;
  /**
   * What "Open the example vault" would copy (the example the engine brings): its areas and the number of its files.
   * `null` or missing: this hub has none to offer.
   */
  example?: { areas: string[]; files: number } | null;
}

/** A step of the first start: whether the person chose something, and what is missing now (`null`: nothing). */
export interface SetupStep {
  chosen: boolean;
  problem: string | null;
}

/** The kinds of container whose images the hub hands on (`GET /api/tasks/asset`). */
/**
 * What a read of an asset gave: the picture with the tag of its bytes (null when the hub names none), `'same'` when it
 * is unchanged since the tag the page held, null when there is none to draw.
 */
export type AssetAnswer = { blob: Blob; tag: string | null } | 'same' | null;

/** The places of a task as the hub gives them: the engine's document, each place with `open` (the hub can open it). */
export type CodePlacesAnswer = Omit<CodePlacesDocument, 'places'> & {
  places: (CodePlaceResolved & { open?: boolean })[];
};

/**
 * What a read of a file of a report gave (`GET report_file`): its bytes and whether the text was cut after its first
 * part, `too_large` over its limit, null when the report does not name it or it cannot be read.
 */
export type ReportFileAnswer = { blob: Blob; truncated: boolean } | 'too_large' | null;

/**
 * A path for the query as the hub reads it (`decoded_file`): letters, digits, `. _ - /` as they are, every other
 * character as the escapes of its UTF-8 bytes (`encodeURIComponent` leaves `! ' ( ) * ~` as they are; the hub takes
 * no such character plain).
 */
export function queryPath(path: string): string {
  return encodeURIComponent(path)
    .replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%2F/gi, '/');
}

export type AssetOwner = 'task' | 'plan' | 'project' | 'path' | 'meeting' | 'checklist';

/** The question of `checklist`: the list, the engine's filter (days of `created`, a tag, words, the state) and a page. */
export interface ChecklistQuery {
  id: string;
  since?: string;
  until?: string;
  tag?: string;
  q?: string;
  state?: 'open' | 'done' | 'all';
  limit?: number;
  offset?: number;
}

/** `path` with the values of `query` that are there. */
function withQuery(path: string, query: object): string {
  const parts = Object.entries(query)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`);
  return parts.length > 0 ? `${path}?${parts.join('&')}` : path;
}

/** A route of the choice of a repository of GitHub. */
export type GithubRoute = Parameters<GithubHub['post']>[0];

export class Hub extends HubClient<Snapshot> {
  constructor(fetchFn: typeof fetch, base: string = '') {
    super(fetchFn, '/api/tasks', base);
  }

  /** What this build is and which engine answers (APP-09): only the words the page shows are taken from the hub. */
  async about(): Promise<About> {
    const doc = await this.json<Record<string, unknown>>('/api/tasks/about');
    const text = textOf;
    const engine = doc['engine'];
    const pinned = doc['pinned'];
    const part = (v: unknown, key: string): string | null =>
      typeof v === 'object' && v !== null ? text((v as Record<string, unknown>)[key]) : null;
    return {
      app: text(doc['app']) ?? 'tasks-desktop',
      version: text(doc['version']) ?? '',
      build: text(doc['build']),
      os: text(doc['os']) ?? '',
      arch: text(doc['arch']) ?? '',
      mode: text(doc['mode']),
      engine:
        typeof engine === 'object' && engine !== null
          ? { version: part(engine, 'version'), git: part(engine, 'git'), nvim: part(engine, 'nvim') }
          : null,
      engineProblem: text(doc['engine_problem']),
      pinned: { engine: part(pinned, 'engine'), lib: part(pinned, 'lib') },
      marker: parseMarker(doc['marker']),
    };
  }

  /** One task with its body. A `signal` that aborts drops the request: the hub then never starts the read. */
  task(id: string, signal?: AbortSignal): Promise<TaskDocument> {
    const path = `/api/tasks/task?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`;
    return this.json<TaskDocument>(path, signal ? { signal } : undefined);
  }

  /**
   * The finished task `id`, read by the engine from its area's Backlog (`task` with `finished`, capability
   * `task_finished`); `not_found` when there is none. Not for a phone (the hub refuses it).
   */
  finishedTask(id: string, signal?: AbortSignal): Promise<TaskDocument> {
    const path = `/api/tasks/task?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}&finished=1`;
    return this.json<TaskDocument>(path, signal ? { signal } : undefined);
  }

  /** The ids of the open tasks in the order of `sort` (the engine's), in one answer. */
  async order(sort: string, signal?: AbortSignal): Promise<{ ids: string[] }> {
    const doc = await this.json<Order>(`/api/tasks/order?sort=${encodeURIComponent(sort)}`, signal ? { signal } : undefined);
    return { ids: doc.ids };
  }

  /**
   * The open tasks that match `query`, summed up by area (the engine's `list` with `group_by` `area`, capability
   * `list_query`): the answer's `groups`. Its items are one task at most; the sums cover every matching task.
   */
  listGroups(query: SumsQuery, signal?: AbortSignal): Promise<List> {
    // A query value holds no comma and no `<`: the lists go joined by `/`, a bound of the effort by its own word.
    const list = (v: string) => v.split(',').map(encodeURIComponent).join('/');
    const parts: string[] = [];
    if (query.area) parts.push(`area=${list(query.area)}`);
    if (query.status) parts.push(`status=${list(query.status)}`);
    if (query.effort) {
      const bound = /^(<=|>=)(.+)$/.exec(query.effort);
      if (bound) parts.push(`${bound[1] === '>=' ? 'effort_min' : 'effort_max'}=${encodeURIComponent(bound[2]!)}`);
      else parts.push(`effort=${list(query.effort)}`);
    }
    if (query.missing) parts.push(`missing=${list(query.missing)}`);
    const path = `/api/tasks/list_groups${parts.length > 0 ? `?${parts.join('&')}` : ''}`;
    return this.json<List>(path, signal ? { signal } : undefined);
  }

  /** The named lists of the engine (read only). */
  lists(): Promise<NamedLists> {
    return this.json<NamedLists>('/api/tasks/lists');
  }

  /**
   * What to start next, five alternatives. `notCategory`: categories whose ready tasks the engine leaves out (capability
   * `next_not_category`; the hub takes them joined by dots); none: the engine's pick over all.
   */
  next(notCategory: readonly string[] = []): Promise<Next> {
    const without = notCategory.length > 0 ? `&not_category=${notCategory.map(encodeURIComponent).join('.')}` : '';
    return this.json<Next>(`/api/tasks/next?n=5${without}`);
  }

  areas(): Promise<HubAreas & Areas> {
    return this.json<HubAreas & Areas>('/api/tasks/areas');
  }

  /** The vaults the hub can read; the hub answers 404 when it has no list. */
  vaults(): Promise<VaultList> {
    return this.json<VaultList>('/api/vaults');
  }

  /** End this tab's session: the hub forgets the token and closes the streams that are open with it. */
  logout(): Promise<void> {
    return this.post('/api/session/logout', {});
  }

  private vaultPost(path: string, body: Record<string, unknown>): Promise<void> {
    return this.post(path, body);
  }

  /** The ranges of the fields as the engine names them (its `hello.enums`, passed on by the hub). */
  enums(): Promise<{ enums: unknown }> {
    return this.json<{ enums: unknown }>('/api/tasks/enums');
  }

  /** The fields the open tasks can be grouped by, with their values and how each is written (the engine's). */
  /**
   * The mail with the chosen reminders, as the hub writes it for `to` (only tasks of public and internal areas are in
   * it; the rest is named with the reason). With `send` it is sent, and `digest` names the mail that was shown: the
   * hub refuses with `mail_changed` when it would send another one, and with `mail_not_set_up` without a mail account.
   */
  async remindersMail(body: { to: string; ids: string[]; lang: 'de' | 'en'; send: boolean; digest?: string }): Promise<RemindersMail> {
    return parseRemindersMail(await this.postJson<unknown>('/api/tasks/reminders/mail', body));
  }

  /** The repo tiles of this device (`hub.repos`): no path, ever. */
  async repos(): Promise<HubRepos> {
    return parseRepos(await this.json<unknown>('/api/tasks/repos'));
  }

  /** The folders below `REPOS_DIR` that are no tile yet, by name: what the form of a new tile offers. */
  async repoSuggest(): Promise<string[]> {
    return parseSuggestions(await this.json<unknown>('/api/tasks/repos/suggest'));
  }

  /**
   * The state of the repo of a tile: its checkout and the CI of its newest pushed commit, as the hub asked `git` and
   * `gh` (throttled there). `fresh` asks `git` again now.
   */
  async repoStatus(id: string, fresh: boolean): Promise<RepoStatus> {
    return parseRepoStatus(await this.json<unknown>(`/api/tasks/repos/status?id=${encodeURIComponent(id)}${fresh ? '&fresh=1' : ''}`));
  }

  /** Whether phones are paired and the person was told what they see now (`PhoneViewNotice`). */
  async phoneView(): Promise<{ paired: boolean; told: boolean; brief: boolean }> {
    const doc = await this.json<{ paired?: unknown; told?: unknown; brief?: unknown }>('/api/tasks/phone_view');
    return { paired: doc.paired === true, told: doc.told === true, brief: doc.brief === true };
  }

  /** Whether phones may read the short report: as it is switched on here. */
  async phoneBrief(on: boolean): Promise<void> {
    await this.postJson('/api/tasks/phone_view', { brief: on });
  }

  async phoneViewTold(): Promise<void> {
    await this.postJson('/api/tasks/phone_view', { told: true });
  }

  /** How far the vault lies behind its server, as the hub saw it last (it starts no look). */
  async vaultSync(): Promise<VaultSync> {
    return parseVaultSync(await this.json<unknown>('/api/tasks/vault_sync'));
  }

  /** A folder as a tile of a group; the answer is the new document. */
  async repoAdd(body: { path: string; name?: string; group: string }): Promise<HubRepos> {
    return parseRepos(await this.postJson<unknown>('/api/tasks/repos/add', body));
  }

  /** The groups and names on the state read; another state is an `ApiError` with the code `stale`. */
  async repoSave(body: { rev: string; groups: RepoGroup[]; names: Record<string, string> }): Promise<HubRepos> {
    return parseRepos(await this.postJson<unknown>('/api/tasks/repos/save', body));
  }

  /** Show the folder of a tile in the file manager, or start Neovim in it (`what`). */
  repoOpen(id: string, what: 'folder' | 'nvim'): Promise<void> {
    return this.post('/api/tasks/repos/open', { id, what });
  }

  /**
   * The image of a tile, read with the session (an `<img src>` would not send it) as a blob the page shows from an
   * address it makes itself; `null` when the repo has none or it could not be read.
   */
  async repoImage(id: string): Promise<Blob | null> {
    if (!/^[a-z0-9]{8}$/.test(id)) return null;
    try {
      const response = await this.request(`/api/tasks/repos/image?id=${id}`);
      return response.ok ? await response.blob() : null;
    } catch {
      return null;
    }
  }

  groupings(): Promise<Groupings> {
    return this.json<Groupings>('/api/tasks/groupings');
  }

  /** The saved views of the vault, each with the version of its file. */
  views(): Promise<Views> {
    return this.json<Views>('/api/tasks/views');
  }

  /** Remember a folder as a vault; the page has asked the person first. */
  addVault(name: string, path: string): Promise<void> {
    return this.vaultPost('/api/vaults/add', { name, path, confirm: true });
  }

  /** Make a folder that is new (or empty) a vault with one area; the page has asked the person first. It does not register it. */
  createVault(path: string, area: string): Promise<void> {
    return this.vaultPost('/api/tasks/vault_create', { path, area, confirm: true });
  }

  /** Show the folder of the vault the hub reads in the file manager (the page names no folder). */
  revealVault(): Promise<void> {
    return this.vaultPost('/api/tasks/vault_reveal', {});
  }

  /** Run the test sheets of a task, unless a run is under way; where the job stands. */
  startSheetRun(id: string): Promise<SheetRunState> {
    return this.postJson<SheetRunState>('/api/tasks/sheet_run', { id });
  }

  sheetRun(): Promise<SheetRunState> {
    return this.json<SheetRunState>('/api/tasks/sheet_run');
  }

  /** Start the check over all vaults, unless it runs; where it stands. */
  startCheckAll(): Promise<CheckAll> {
    return this.postJson<CheckAll>('/api/tasks/check_all', {});
  }

  checkAll(): Promise<CheckAll> {
    return this.json<CheckAll>('/api/tasks/check_all');
  }

  /**
   * The other vaults of the hub with their areas, for "Make it a task" of an entry of a list; null where the hub has
   * none to offer (one vault, the web variant, a refusal): the choice then holds the areas of this vault alone. A read
   * that failed (the hub out of reach or restarting, a fault of its own) throws: it is no answer, and asked again.
   */
  async promoteTargets(): Promise<PromoteTargets | null> {
    let doc: PromoteTargets;
    try {
      doc = await this.json<PromoteTargets>('/api/tasks/promote_targets');
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) return null;
      throw e;
    }
    return Array.isArray(doc.vaults) && doc.vaults.length > 0 ? doc : null;
  }

  /**
   * The entry `id` (on the version `if_match`) made a task of `area` in the other vault `vault`; the entry stays, done,
   * with the id of the task. A refusal that wrote nothing is an `ApiError`; a task made before a later step failed is
   * the answer with `done: false` (what was done stands, see `crossvault.rs` of the hub).
   */
  async promoteAcross(request: { id: string; if_match: string; vault: string; area: string }): Promise<PromoteAcross> {
    const response = await this.request('/api/tasks/promote_across', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    const doc = (await response.json().catch(() => null)) as {
      task?: unknown;
      moved?: unknown;
      vault?: unknown;
      error?: { code?: unknown; message?: unknown; task?: unknown; vault?: unknown; step?: unknown; entry_gone?: unknown };
    } | null;
    if (response.ok && typeof doc?.task === 'string') {
      // the name the hub tells (the web variant names a folder by its name, the request by its id)
      const vault = typeof doc.vault === 'string' && doc.vault !== '' ? doc.vault : request.vault;
      return { done: true, task: doc.task, moved: typeof doc.moved === 'number' ? doc.moved : 0, vault };
    }
    const error = doc?.error;
    if (error?.code === 'partly_done' && typeof error.task === 'string') {
      return {
        done: false,
        task: error.task,
        vault: typeof error.vault === 'string' && error.vault !== '' ? error.vault : request.vault,
        step: typeof error.step === 'string' ? error.step : '',
        entryGone: error.entry_gone === true,
        message: typeof error.message === 'string' ? error.message : '',
      };
    }
    throw new ApiError(
      response.status,
      typeof error?.code === 'string' ? error.code : 'http_error',
      typeof error?.message === 'string' ? error.message : `HTTP ${response.status}`,
    );
  }

  /**
   * Ask the browser for another folder of the web variant again (`promote_allow`), from the click on "Allow access" of
   * the choice of "Make it a task": what access the folder has now. Only the web variant has the route.
   */
  async promoteAllow(vault: string): Promise<'granted' | 'prompt' | 'denied' | 'gone'> {
    const doc = await this.postJson<{ access?: unknown }>('/api/tasks/promote_allow', { vault });
    const access = doc.access;
    return access === 'granted' || access === 'prompt' || access === 'gone' ? access : 'denied';
  }

  /** Whether the hub starts at login; null where there is no such thing to switch (this system, the web variant). */
  async autostart(): Promise<boolean | null> {
    try {
      const doc = await this.json<{ on: boolean | null }>('/api/tasks/autostart');
      return typeof doc.on === 'boolean' ? doc.on : null;
    } catch {
      return null;
    }
  }

  /** Register the hub at login or take it away; what is true afterwards. */
  async setAutostart(on: boolean): Promise<boolean | null> {
    const doc = await this.postJson<{ on: boolean | null }>('/api/tasks/autostart', { on });
    return typeof doc.on === 'boolean' ? doc.on : null;
  }

  /**
   * Whether a hub in the background stays without a page (`keep_running` of its settings); null where there is no such
   * thing to switch (a hub without settings, the web variant).
   */
  async keepRunning(): Promise<boolean | null> {
    try {
      const doc = await this.json<{ on: boolean | null }>('/api/tasks/keep_running');
      return typeof doc.on === 'boolean' ? doc.on : null;
    } catch {
      return null;
    }
  }

  /**
   * Whether ai-desktop is on this machine and running, as the hub finds it; null where nobody can say (the web variant
   * has no such route, a hub that is gone). Only this decides whether the page offers its AI functions at all.
   */
  async aiDesktop(): Promise<AiDesktop | null> {
    try {
      const doc = await this.json<Partial<AiDesktop>>('/api/tasks/ai_desktop');
      const port = Number.isInteger(doc.port) && (doc.port ?? 0) > 0 && (doc.port ?? 0) < 65536 ? doc.port : null;
      return { installed: doc.installed === true, running: doc.running === true, port };
    } catch {
      return null;
    }
  }

  /**
   * Hand a task to an agent of ai-desktop: the hub reads the file and sends it with the secret of ai-desktop, which the
   * page never sees. The answer is the job; a refusal (ai-desktop not running, refused) is an `ApiError` with its text.
   */
  handToAgent(id: string, mode: 'prefill' | 'run', kind: AgentKind): Promise<AgentJob> {
    return this.postJson<AgentJob>('/api/tasks/agent', { id, mode, kind });
  }

  /** The files of repositories a task names and the local models; nothing is sent to a model by it. */
  agentFiles(id: string): Promise<AgentFiles> {
    return this.postJson<AgentFiles>('/api/tasks/agent_files', { id });
  }

  /** Hand a task and the chosen files to a local model; the hub refuses any other, and a file that changed since. */
  sendAgentCode(id: string, model: string, files: { repo: string; file: string; sha256: string }[]): Promise<{ job_id: string }> {
    return this.postJson<{ job_id: string }>('/api/tasks/agent_code', { id, model, files });
  }

  agentCodeResult(job: string): Promise<AgentCodeState> {
    return this.postJson<AgentCodeState>('/api/tasks/agent_code_result', { job });
  }

  /** Put such a job away (a running one ends). */
  async dropAgentCode(job: string): Promise<void> {
    await this.postJson<unknown>('/api/tasks/agent_code_drop', { job });
  }

  /**
   * A one-time ticket that signs the dashboard of ai-desktop in (`POST /api/tasks/agent_ticket`): the hub holds the
   * control secret and asks ai-desktop for it. Hex only, or null (an ai-desktop without the route, not running, a
   * refusal): the dashboard is then opened as it is. The ticket belongs into the fragment of the address and nowhere else.
   */
  async agentTicket(): Promise<string | null> {
    try {
      const doc = await this.postJson<{ ticket?: unknown }>('/api/tasks/agent_ticket', {});
      return typeof doc.ticket === 'string' && /^[0-9a-f]{1,128}$/i.test(doc.ticket) ? doc.ticket : null;
    } catch {
      return null;
    }
  }

  /**
   * "Suggest fields" of the new-task form: the hub sends the free text and the values of the vault (asked of the
   * engine by the hub) to ai-desktop as a job of the kind `draft-task`, as private (the area is not chosen yet). The
   * answer is the job.
   */
  sendDraft(text: string): Promise<DraftJob> {
    return this.postJson<DraftJob>('/api/tasks/draft', { text });
  }

  /** Put a draft away that waits for a yes nobody gives (a no on the page, a closed form). */
  async dropDraft(job: string): Promise<void> {
    await this.postJson<unknown>('/api/tasks/draft_drop', { job });
  }

  /**
   * Where a review or a prepared decision stands: its status and, once done, the answer taken apart by the engine
   * (`sections` to adopt, a review's `follow_up`, a decision's `questions_added`).
   */
  agentResult(job: string, id: string, kind: AnswerKind): Promise<AnswerState> {
    return this.postJson<AnswerState>('/api/tasks/agent_result', { job, id, kind });
  }

  /**
   * What the engine would do with an intent `wkd-intent/1` (the text as it was pasted): never carried out here. A
   * refusal of the hub or the engine is an `ApiError` with its words.
   */
  async intent(text: string): Promise<IntentAnswer> {
    const answer = parseIntentAnswer(await this.postJson<unknown>('/api/tasks/intent', { text }));
    if (answer === null) throw new ApiError(502, 'engine_failed', 'the engine did not answer the intent');
    return answer;
  }

  /** Where a draft stands: its status and, once done, `draft` or `draft_error`. */
  draftJob(job: string): Promise<DraftState> {
    return this.postJson<DraftState>('/api/tasks/draft_job', { job });
  }

  /** Run a draft that waits for a yes (the model of ai-desktop is not local), after the person said yes. */
  async confirmDraft(job: string): Promise<void> {
    await this.postJson<unknown>('/api/tasks/draft_confirm', { job });
  }

  /**
   * "Split into tasks" of a plan: the hub sends the plan file and the list of its tasks to ai-desktop as a job of the
   * kind `split-plan`. The answer is the job.
   */
  splitPlan(plan: string): Promise<SplitJob> {
    return this.postJson<SplitJob>('/api/tasks/split', { plan });
  }

  /** Where a split stands: its status and, once done, the block of drafts (`block`) or why there is none. */
  splitJob(job: string): Promise<SplitState> {
    return this.postJson<SplitState>('/api/tasks/split_job', { job });
  }

  /** Run a split that waits for a yes (a private area on a model that is not local), after the person said yes. */
  async confirmSplit(job: string): Promise<void> {
    await this.postJson<unknown>('/api/tasks/split_confirm', { job });
  }

  /** Put a split that waited for a yes away in ai-desktop: the person said no, or closed the dialog while it asked. */
  async dropSplit(job: string): Promise<void> {
    await this.postJson<unknown>('/api/tasks/split_drop', { job });
  }

  /** What ai-desktop would get to propose questions for the self check of `path`: built by the hub, sent nowhere yet. */
  questionsText(path: string): Promise<QuestionsText> {
    return this.postJson<QuestionsText>('/api/tasks/questions_text', { path });
  }

  /** Ask ai-desktop for the questions; `digest` names the text the person saw, any other is not sent. */
  askQuestions(path: string, digest: string): Promise<DraftJob> {
    return this.postJson<DraftJob>('/api/tasks/questions', { path, digest });
  }

  /** Where the questions stand: the status and, once done, `draft` or `draft_error`. */
  questionsJob(job: string): Promise<PathJobState> {
    return this.postJson<PathJobState>('/api/tasks/questions_job', { job });
  }

  /** Run a job for questions that waits for a yes (a private path, a model that is not local). */
  async confirmQuestions(job: string): Promise<void> {
    await this.postJson<unknown>('/api/tasks/questions_confirm', { job });
  }

  /** Put a job for questions away that waited for a yes nobody gives. */
  async dropQuestions(job: string): Promise<void> {
    await this.postJson<unknown>('/api/tasks/questions_drop', { job });
  }

  /** What ai-desktop would get to propose XP and rewards for `path`: built by the hub, sent nowhere yet. */
  xpText(path: string): Promise<XpText> {
    return this.postJson<XpText>('/api/tasks/xp_text', { path });
  }

  /** Ask ai-desktop for XP and rewards; `digest` names the text the person saw, any other is not sent. */
  askXp(path: string, digest: string): Promise<DraftJob> {
    return this.postJson<DraftJob>('/api/tasks/xp', { path, digest });
  }

  /** Where the XP and rewards stand: the status and, once done, `draft` or `draft_error`. */
  xpJob(job: string): Promise<PathJobState> {
    return this.postJson<PathJobState>('/api/tasks/xp_job', { job });
  }

  /** Run a job for XP that waits for a yes (a private path, a model that is not local). */
  async confirmXp(job: string): Promise<void> {
    await this.postJson<unknown>('/api/tasks/xp_confirm', { job });
  }

  /** Put a job for XP away that waited for a yes nobody gives. */
  async dropXp(job: string): Promise<void> {
    await this.postJson<unknown>('/api/tasks/xp_drop', { job });
  }

  /** Ask ai-desktop to draw a badge for a level of `path` from the person's words; only they go out. */
  askBadge(path: string, prompt: string): Promise<DraftJob> {
    return this.postJson<DraftJob>('/api/tasks/badge', { path, prompt });
  }

  /** Where the badge stands: the status and, once done, `image` or `image_error`. */
  badgeJob(job: string): Promise<BadgeJobState> {
    return this.postJson<BadgeJobState>('/api/tasks/badge_job', { job });
  }

  /** Draw a badge that waits for a yes (a model that is not local; the hub sends every badge as private). */
  async confirmBadge(job: string): Promise<void> {
    await this.postJson<unknown>('/api/tasks/badge_confirm', { job });
  }

  /** Put a job for a badge away that waited for a yes nobody gives. */
  async dropBadge(job: string): Promise<void> {
    await this.postJson<unknown>('/api/tasks/badge_drop', { job });
  }

  /** The picture of a badge, once: the hub takes it from ai-desktop, checks it and hands the bytes on. Nothing is written. */
  async badgePicture(job: string): Promise<Blob> {
    const response = await this.request('/api/tasks/badge_picture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ job }),
    });
    if (!response.ok) throw await failure(response);
    return response.blob();
  }

  /** The variables the engine gets besides the fixed ones, named with whether each is set; null: this hub has no list. */
  async engineVars(): Promise<EngineVars | null> {
    try {
      return parseEngineVars(await this.json<unknown>('/api/tasks/engine_vars'));
    } catch {
      return null;
    }
  }

  /**
   * The folders whose PDFs the hub may open, and the viewer; null: this hub opens no reading place (no such route, not for
   * this device). Any other failure throws: taken for "none", the dialog would show an empty list and save it.
   */
  async reading(): Promise<Reading | null> {
    try {
      return parseReading(await this.json<unknown>('/api/tasks/reading'));
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 403)) return null;
      throw error;
    }
  }

  /**
   * Keep the folders and the viewer; the answer is what the settings say afterwards. The hub's refusal throws, with the
   * folder when it is about one (`FolderRefused`).
   */
  async setReading(folders: string[], viewer: Viewer): Promise<Reading> {
    const response = await this.request('/api/tasks/reading', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folders, viewer }),
    });
    if (!response.ok) {
      const refusal = await failure(response.clone());
      const folder = refusedFolder(await response.json().catch(() => null), folders);
      throw folder === null ? refusal : new FolderRefused(folder, refusal.message);
    }
    const doc = parseReading(await response.json());
    if (!doc) throw new Error('the hub answered no settings');
    return doc;
  }

  /** The folders sync services keep on the PC of the hub, and the largest copy. */
  cloud(): Promise<Cloud> {
    return this.json<Cloud>('/api/tasks/cloud');
  }

  /** One change of them; `pick` shows the folder dialog of the system on the PC. The answer is what holds afterwards. */
  async setCloud(change: CloudChange): Promise<Cloud> {
    return (await this.cloudPost('cloud', change)).json() as Promise<Cloud>;
  }

  /** The entries of the folder `path` below the folder of `service`. */
  async cloudList(service: string, path: string): Promise<{ entries: CloudEntry[]; more: boolean }> {
    return (await this.cloudPost('cloud_list', { service, path })).json() as Promise<{ entries: CloudEntry[]; more: boolean }>;
  }

  /** What each reference of a task leads to on this device (`name` is the reference). */
  async cloudRefs(id: string): Promise<CloudEntry[]> {
    const path = `/api/tasks/cloud_refs?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`;
    return (await this.json<{ refs: CloudEntry[] }>(path)).refs;
  }

  /** Show the folder of a reference of a task in the file manager of the PC. */
  openCloudRef(id: string, ref: string): Promise<void> {
    return this.vaultPost('/api/tasks/cloud_open', { id, ref });
  }

  /** The bytes of a file, for a copy; the hub refuses one that is too large or only online. */
  async cloudCopy(ref: string): Promise<Blob> {
    return (await this.cloudPost('cloud_copy', { ref })).blob();
  }

  private async cloudPost(route: string, body: object): Promise<Response> {
    const response = await this.request(`/api/tasks/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw await failure(response);
    return response;
  }

  /** Let the hub open the PDF a link of a learning point names. Its refusal throws (`no_reading_folder`, `link_changed`, ...). */
  openLink(place: LinkPlace): Promise<OpenedLink> {
    return this.postJson<OpenedLink>('/api/tasks/open_link', place);
  }

  /** Keep `names` as the list and start the engine anew with it; the answer is the list afterwards. The hub's refusal throws. */
  async setEngineVars(names: string[]): Promise<EngineVars> {
    const doc = parseEngineVars(await this.postJson<unknown>('/api/tasks/engine_vars', { vars: names }));
    if (!doc) throw new Error('the hub answered no list');
    return doc;
  }

  /** Where a calendar goes as an `.ics` file; null: this hub has no such route or could not say. */
  async timeExport(calendar: TimeCalendar = 'work'): Promise<TimeExportState | null> {
    try {
      return parseTimeExport(await this.json<unknown>(`/api/tasks/time_export${calendarQuery(calendar)}`));
    } catch {
      return null;
    }
  }

  /** Keep a target, write its file now, or forget it; the state afterwards (a writing that failed is in it). */
  async setTimeExport(order: TimeExportOrder, calendar: TimeCalendar = 'work'): Promise<TimeExportState> {
    const doc = parseTimeExport(await this.postJson<unknown>(`/api/tasks/time_export${calendarQuery(calendar)}`, order));
    if (!doc) throw new Error('the hub answered no calendar file');
    return doc;
  }

  /** The calendars of other programs this PC has for the vault; null: this hub has none to offer or could not say. */
  async calendars(): Promise<CalendarsState | null> {
    try {
      return parseCalendars(await this.json<unknown>('/api/tasks/calendars'));
    } catch {
      return null;
    }
  }

  /** Add or take away a source; the list afterwards. */
  async setCalendars(order: CalendarOrder): Promise<CalendarsState> {
    const doc = parseCalendars(await this.postJson<unknown>('/api/tasks/calendars', order));
    if (!doc) throw new Error('the hub answered no calendars');
    return doc;
  }

  /** The events of the sources in a window of days, in the zone `tz`; `refresh` asks the links now. */
  async calendarEvents(query: { from: string; to: string; tz: string; refresh?: boolean }, signal?: AbortSignal): Promise<ForeignRead> {
    const { from, to, tz, refresh } = query;
    const path = `/api/tasks/calendar_events?from=${from}&to=${to}&tz=${encodeURIComponent(tz)}${refresh === true ? '&refresh=1' : ''}`;
    const doc = parseCalendarEvents(await this.json<unknown>(path, signal ? { signal } : undefined));
    if (!doc) throw new Error('the hub answered no events');
    return doc;
  }

  /** The address of a calendar, without the address itself; null: this hub has no such route or could not say. */
  async timeFeed(calendar: TimeCalendar = 'work'): Promise<TimeFeedState | null> {
    try {
      return parseTimeFeed(await this.json<unknown>(`/api/tasks/time_feed${calendarQuery(calendar)}`));
    } catch {
      return null;
    }
  }

  /** Switch the calendar address on or off, make a new one, or have it told; the state afterwards. */
  async setTimeFeed(order: TimeFeedOrder, calendar: TimeCalendar = 'work'): Promise<TimeFeedState> {
    const doc = parseTimeFeed(await this.postJson<unknown>(`/api/tasks/time_feed${calendarQuery(calendar)}`, order));
    if (!doc) throw new Error('the hub answered no calendar address');
    return doc;
  }

  /** The mail account of the hub (never its password); null: this hub has no such route (the web variant). */
  async mailAccount(): Promise<MailAccount | null> {
    try {
      return parseMailAccount(await this.json<unknown>('/api/tasks/mail_account'));
    } catch {
      return null;
    }
  }

  /** Keep `account` as the mail account, or take it and its password away (null); the account afterwards. */
  async setMailAccount(account: AccountSettings | null): Promise<MailAccount> {
    const doc = parseMailAccount(await this.postJson<unknown>('/api/tasks/mail_account', { account }));
    if (!doc) throw new Error('the hub answered no mail account');
    return doc;
  }

  /** Store the password in the keyring of the hub's system, or delete it (null); the account afterwards, never the password. */
  async setMailPassword(password: string | null): Promise<MailAccount> {
    const doc = parseMailAccount(await this.postJson<unknown>('/api/tasks/mail_password', { password }));
    if (!doc) throw new Error('the hub answered no mail account');
    return doc;
  }

  /** Whether the hub's engine answers and what can be done to it; null: this hub has no such route (the web variant). */
  async hubControl(): Promise<HubControl | null> {
    try {
      return parseHubControl(await this.json<unknown>('/api/tasks/control'));
    } catch {
      return null;
    }
  }

  /** Let the hub start its engine anew; the state afterwards. The hub's refusal (the engine did not start) throws. */
  async restartEngine(): Promise<HubControl> {
    const doc = parseHubControl(await this.postJson<unknown>('/api/tasks/control', { action: RESTART_ENGINE }));
    if (!doc) throw new Error('the hub answered no state');
    return doc;
  }

  /** Give a hub in the background the order to stay, or take it back; what the settings say afterwards. */
  async setKeepRunning(on: boolean): Promise<boolean | null> {
    const doc = await this.postJson<{ on: boolean | null }>('/api/tasks/keep_running', { on });
    return typeof doc.on === 'boolean' ? doc.on : null;
  }

  /**
   * Ask the person for a folder with the dialog of the system on the machine of the hub (a page cannot show one with a
   * path). The folder they chose, or `null` when the dialog was closed; the page names nothing.
   */
  async pickVaultFolder(): Promise<string | null> {
    const doc = await this.postJson<{ path: string | null }>('/api/tasks/vault_pick', {});
    return typeof doc.path === 'string' && doc.path !== '' ? doc.path : null;
  }

  /** The routes of the choice of a repository of GitHub, as the picker of the kit asks them (`githubHubSource`). */
  github(route: GithubRoute, body: object, signal?: AbortSignal): Promise<unknown> {
    return this.postJson<unknown>(`/api/tasks/${route}`, body, signal);
  }

  /** What the page of the first start shows: what stops the engine, what is offered about the installation. */
  async setup(): Promise<SetupInfo> {
    const doc = await this.json<Record<string, unknown>>('/api/tasks/setup');
    const install = doc['install'];
    return {
      problem: textOf(doc['problem']),
      install: INSTALL_OFFERS.includes(install as InstallOffer) ? (install as InstallOffer) : null,
      pickProgram: doc['pick_program'] === true,
      program: textOf(doc['program']) ?? 'nvim',
      example: exampleOf(doc['example']),
    };
  }

  /**
   * The hub shows the folder dialog, copies its example vault into the (empty) folder the person chose and keeps that
   * copy as the vault. The page names no folder.
   */
  async setupExample(): Promise<SetupStep> {
    const doc = await this.postJson<Record<string, unknown>>('/api/tasks/setup_example', {});
    return { chosen: doc['chosen'] === true, problem: textOf(doc['problem']) };
  }

  /**
   * The hub shows the folder dialog and keeps the folder the person chose as the vault (with `area`: makes it a new vault
   * with that area first). The page names no folder.
   */
  async setupVault(area: string | null): Promise<SetupStep> {
    const doc = await this.postJson<Record<string, unknown>>('/api/tasks/setup_vault', area === null ? {} : { area });
    return { chosen: doc['chosen'] === true, problem: textOf(doc['problem']) };
  }

  /** The hub shows the file dialog for the program of Neovim, probes the choice and keeps it. */
  async setupNvim(): Promise<SetupStep> {
    const doc = await this.postJson<Record<string, unknown>>('/api/tasks/setup_nvim', {});
    return { chosen: doc['chosen'] === true, problem: textOf(doc['problem']) };
  }

  /** Install the program (the hub stops and comes back from the installed copy, which opens the page anew). */
  installProgram(autostart: boolean, shortcut: boolean): Promise<void> {
    return this.post('/api/tasks/setup_install', { autostart, shortcut });
  }

  /** The person does not want the installation: it is not offered again. */
  declineInstall(): Promise<void> {
    return this.post('/api/tasks/setup_install', { decline: true });
  }

  removeVault(name: string): Promise<void> {
    return this.vaultPost('/api/vaults/remove', { name });
  }

  /**
   * The folder of the vault `name` moved: the hub reads it from `path` from now on (the person confirmed it). True when
   * it was the vault that is read, whose engine the hub started anew for the new folder.
   */
  async moveVault(name: string, path: string): Promise<boolean> {
    const doc = await this.postJson<{ reread?: unknown }>('/api/vaults/update', { name, path, confirm: true });
    return doc.reread === true;
  }

  /** Open a conflict copy the last check found (its `file`) in the editor. */
  openFinding(file: string): Promise<void> {
    return this.vaultPost('/api/tasks/check_open', { file });
  }

  /**
   * Show the file of a task in Neovim, in a window of its own (the hub starts it; the page names only the task), or of
   * a field of knowledge with `kind` `competence` (its id; the engine names its file).
   */
  openInEditor(id: string, kind?: 'competence'): Promise<void> {
    return this.vaultPost('/api/tasks/open', { id, kind });
  }

  /** The places in code a task names and whether docmap-desktop is found (`GET /api/tasks/docmap`); throws without a hub. */
  docmapPlaces(id: string): Promise<DocmapPlaces> {
    return this.json<DocmapPlaces>(`/api/tasks/docmap?id=${id}`);
  }

  /** Open docmap-desktop at the `index`-th place of a task (the page names the task and the number, never a path). */
  openInDocmap(id: string, index: number): Promise<void> {
    return this.vaultPost('/api/tasks/docmap_open', { id, index });
  }

  /** Show the CI state of these commits (`<repo>@<sha>`) in testing-desktop; throws with its code when it cannot. */
  showCommitsCi(commits: readonly string[]): Promise<void> {
    return this.vaultPost('/api/tasks/commits_ci', { commits });
  }

  /** Show in testing-desktop what ran on a machine (`this`: the one of the hub); throws with its code when it cannot. */
  showTestingMachine(name: string): Promise<void> {
    return this.vaultPost('/api/tasks/testing_machine', { name });
  }

  /**
   * The places in code of a task (`code:`), as the engine resolves them (`tasks.code_places`: repo, the state of the
   * docmap map, the addresses on GitHub), each with `open` when the hub can open the docmap page of its repo here.
   */
  codePlaces(id: string, signal?: AbortSignal): Promise<CodePlacesAnswer> {
    const path = `/api/tasks/code?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`;
    return this.json<CodePlacesAnswer>(path, signal ? { signal } : undefined);
  }

  /** Open the docmap page of the repo of a place of a task at its node (the page names the task and the place). */
  openCodePlace(id: string, place: string): Promise<void> {
    return this.vaultPost('/api/tasks/code_open', { id, place });
  }

  /** Read another vault; the hub swaps what it holds and the page reads everything again. */
  selectVault(name: string): Promise<void> {
    return this.vaultPost('/api/vaults/select', { name });
  }

  /** The tasks whose text holds every word of `query` (the hub searches the text it keeps). */
  search(query: string, signal?: AbortSignal): Promise<SearchResult> {
    const path = `/api/tasks/search?q=${encodeURIComponent(query)}&limit=20`;
    return this.json<SearchResult>(path, signal ? { signal } : undefined);
  }

  /** The path of a read with a query: the values that are set, as `key=value` (a `/` stays one). */
  private listPath(route: string, query: object): string {
    const parts = Object.entries(query)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v)).replace(/%2F/gi, '/')}`);
    return `/api/tasks/${route}${parts.length > 0 ? `?${parts.join('&')}` : ''}`;
  }

  /** The meetings whose days touch a window, or the meetings of one task (`tasks.meetings`, one page). */
  meetings(
    query: { since?: string; until?: string; area?: string; task?: string; limit?: number; offset?: number },
    signal?: AbortSignal,
  ): Promise<Meetings> {
    return this.json<Meetings>(this.listPath('meetings', query), signal ? { signal } : undefined);
  }

  /**
   * The calendar entries that are no meetings of a window of days, with their sums (`tasks.time_entries`): the work time,
   * or with `calendar: 'study'` the private study time instead (capability `time_study`).
   */
  timeEntries(
    query: { since: string; until: string; area?: string; type?: string; tag?: string; source?: string; calendar?: 'study' },
    signal?: AbortSignal,
  ): Promise<TimeEntries> {
    return this.json<TimeEntries>(this.listPath('time_entries', query), signal ? { signal } : undefined);
  }

  /** The figures of the calendar entries of a window of days: sums per day, week, month, year, tag, weekday (`tasks.time_stats`). */
  timeStats(query: { since: string; until: string; area?: string }, signal?: AbortSignal): Promise<TimeStats> {
    return this.json<TimeStats>(this.listPath('time_stats', query), signal ? { signal } : undefined);
  }

  /** The types and categories of the calendar entries, and what of `time-types.json` does not hold (`tasks.time_type_list`). */
  timeTypes(signal?: AbortSignal): Promise<TimeTypes> {
    return this.json<TimeTypes>('/api/tasks/time_type_list', signal ? { signal } : undefined);
  }

  /** The recorded time per learning path of a window of days, work and private study apart (`tasks.time_by_path`). */
  timeByPath(query: { since: string; until: string; area?: string }, signal?: AbortSignal): Promise<TimeByPath> {
    return this.json<TimeByPath>(this.listPath('time_by_path', query), signal ? { signal } : undefined);
  }

  /** The checklists of the vault by title, with how many entries each holds and how many are open (`tasks.checklists`). */
  checklists(signal?: AbortSignal): Promise<Checklists> {
    return this.json<Checklists>('/api/tasks/checklists', signal ? { signal } : undefined);
  }

  /** The entries of one checklist the engine's filter lets through, newest first, one page (`tasks.checklist`). */
  checklist(query: ChecklistQuery, signal?: AbortSignal): Promise<ChecklistDocument> {
    return this.json<ChecklistDocument>(this.listPath('checklist', query), signal ? { signal } : undefined);
  }

  /** The contacts by name, one page (`tasks.contacts`); the tag and the organisation are filtered by the page. */
  contacts(query: { area?: string; limit?: number; offset?: number } = {}, signal?: AbortSignal): Promise<Contacts> {
    return this.json<Contacts>(this.listPath('contacts', query), signal ? { signal } : undefined);
  }

  /**
   * The contacts as one vCard or CSV text to save (`tasks.contacts_export`). The text holds mail addresses and numbers:
   * it goes to the person's file and nowhere else.
   */
  contactsExport(query: ContactsExportQuery, signal?: AbortSignal): Promise<ContactsExport> {
    return this.json<ContactsExport>(this.listPath('contacts_export', query), signal ? { signal } : undefined);
  }

  /**
   * The small picture of a meeting (`meeting/thumb`: 96 px PNG or the SVG of a board), read with the session (an
   * `<img src>` would not send it); `null` for a meeting without a picture (`404 no_image`) or one that cannot be read.
   */
  async meetingThumb(id: string): Promise<Blob | null> {
    try {
      const response = await this.request(`/api/tasks/meeting/thumb?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`);
      return response.ok ? await response.blob() : null;
    } catch {
      return null;
    }
  }

  /**
   * The transcript of a meeting as text (`meeting/transcript`: the file its `transcript` names below
   * `assets/transcripts/`, `vtt`, `srt`, `txt` or `md`); `null` when there is none to read (`404 no_transcript`).
   */
  async meetingTranscript(id: string, signal?: AbortSignal): Promise<string | null> {
    const response = await this.request(
      `/api/tasks/meeting/transcript?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`,
      signal ? { signal } : undefined,
    );
    if (response.status === 404) return null;
    if (!response.ok) throw new ApiError(response.status, 'failed', `transcript: ${response.status}`);
    return await response.text();
  }

  /**
   * An image below `assets/` of a container (`asset`: a task, plan, project, path or meeting), read with the session
   * (an `<img src>` would not send it); `null` when it has no such image, it is too large, or it cannot be read.
   */
  async asset(kind: AssetOwner, id: string, file: string, held?: string): Promise<AssetAnswer> {
    const plain = (text: string) => encodeURIComponent(text).replace(/%2F/gi, '/');
    try {
      const path = `/api/tasks/asset?kind=${kind}&id=${plain(id)}&file=${plain(file)}`;
      // `held`: the tag of the picture the page has; the same bytes answer 304 and the page keeps it.
      const response = await this.request(path, held ? { headers: { 'If-None-Match': held } } : undefined);
      if (response.status === 304) return 'same';
      return response.ok ? { blob: await response.blob(), tag: response.headers.get('ETag') } : null;
    } catch {
      return null;
    }
  }

  /**
   * A part of a recording (a video or a sound) below `assets/` of a container (`media`), asked with the session: the
   * answer as it comes (`206` with `Content-Range`, at most 4 MiB a part). `lib/recordingRead.ts` puts the parts
   * together; a `<video src>` would not send the session.
   */
  media(kind: AssetOwner, id: string, file: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
    const plain = (text: string) => encodeURIComponent(text).replace(/%2F/gi, '/');
    return this.request(`/api/tasks/media?kind=${kind}&id=${plain(id)}&file=${plain(file)}`, { headers, signal });
  }

  /** One contact with its text and its notes (`tasks.contact`). */
  contact(id: string, signal?: AbortSignal): Promise<ContactDocument> {
    const path = `/api/tasks/contact?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`;
    return this.json<ContactDocument>(path, signal ? { signal } : undefined);
  }

  /** The reports or reference works of the vault or an area, by area and newest first (`tasks.reports`). */
  reports(query: { area?: string; kind?: 'report' | 'reference'; search?: string } = {}, signal?: AbortSignal): Promise<Reports> {
    return this.json<Reports>(this.listPath('reports', query), signal ? { signal } : undefined);
  }

  /** One report or reference work with its text and the table of its references (`tasks.report`). */
  report(id: string, signal?: AbortSignal): Promise<ReportDocument> {
    const path = `/api/tasks/report?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`;
    return this.json<ReportDocument>(path, signal ? { signal } : undefined);
  }

  /** The documents and open tasks whose text names one report or reference work (`tasks.report_named_by`). */
  reportNamedBy(id: string, signal?: AbortSignal, finished?: boolean): Promise<ReportNamedByDocument> {
    const path = `/api/tasks/report_named_by?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}${finished ? '&finished=1' : ''}`;
    return this.json<ReportNamedByDocument>(path, signal ? { signal } : undefined);
  }

  /**
   * A file the report `id` names (`path` relative to the vault), read with the session: the bytes, and whether the hub
   * cut the text after its first part (`X-Truncated`).
   */
  async reportFile(id: string, path: string, signal?: AbortSignal): Promise<ReportFileAnswer> {
    const route = `/api/tasks/report_file?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}&file=${queryPath(path)}`;
    try {
      const response = await this.request(route, signal ? { signal } : undefined);
      if (response.status === 413) return 'too_large';
      return response.ok ? { blob: await response.blob(), truncated: response.headers.get('X-Truncated') === '1' } : null;
    } catch {
      return null;
    }
  }

  /** Show the folder of a file the report `id` names in the file manager. */
  revealReportFile(id: string, path: string): Promise<void> {
    return this.vaultPost('/api/tasks/report_file_reveal', { id, file: path });
  }

  /** One rule of the rules-vault the engine knows, with its title, ruleset and text (`tasks.rule`). */
  rule(id: string, signal?: AbortSignal): Promise<RuleDocument> {
    return this.json<RuleDocument>(`/api/tasks/rule?id=${encodeURIComponent(id)}`, signal ? { signal } : undefined);
  }

  /** One meeting with its body and the sections the engine reads (`tasks.meeting`). */
  meeting(id: string, signal?: AbortSignal): Promise<MeetingDocument> {
    const path = `/api/tasks/meeting?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`;
    return this.json<MeetingDocument>(path, signal ? { signal } : undefined);
  }

  /** A line of the quick capture read by the engine into a proposal of a meeting; nothing is written. */
  meetingParse(text: string, signal?: AbortSignal): Promise<MeetingParse> {
    return this.postJson<MeetingParse>('/api/tasks/meeting_parse', { text }, signal);
  }

  /** A whiteboard of the drawing surface saved through the engine's `board_save` (`<name>.ink.json` and its SVG). */
  board(body: BoardRequest): Promise<{ results: BoardSaved[] }> {
    return this.postJson<{ results: BoardSaved[] }>('/api/tasks/board', body);
  }

  /** Changes, through the one door of the engine. The answer says per operation what happened. */
  /** A file from this page becomes an asset of the task: the body is the file, the hub streams it to its disk. */
  async upload(
    id: string,
    file: File,
    kind?: 'video' | 'image' | 'screenshot' | 'audio' | 'transcript' | 'badge',
  ): Promise<Result & { large_for_git?: boolean }> {
    // `kind` names the folder of the asset below `assets/` of the task; the hub takes these six words only (`badge`:
    // the picture of a level of a learning path, with the capability `attach_badge`).
    // A calendar or study entry id (`<area>/<date>#<n>`) carries its place as a separate `n`: the hub's query parser
    // takes no `#` (nor its `%23`, which it reads as not plain text), and reassembles `id#n` itself.
    const hash = id.indexOf('#');
    const base = hash === -1 ? id : id.slice(0, hash);
    const n = hash === -1 ? '' : id.slice(hash + 1);
    const idPart = encodeURIComponent(base).replace(/%2F/gi, '/');
    const path = `/api/tasks/upload?id=${idPart}${n ? `&n=${n}` : ''}${kind ? `&kind=${kind}` : ''}`;
    const response = await this.request(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Upload-Name': encodeURIComponent(file.name),
      },
      body: file,
    });
    if (!response.ok) throw await failure(response);
    return (await response.json()) as Result & { large_for_git?: boolean };
  }

  async ops(request: OpsRequest, signal?: AbortSignal): Promise<Result> {
    const response = await this.request('/api/tasks/ops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) throw await failure(response);
    return (await response.json()) as Result;
  }

  /**
   * The figures of an estimate for some tasks, also as they would be with other efforts and values (`assume`): a
   * question, nothing is written. The engine reckons; the page shows.
   */
  async estimate(
    request: { ids?: string[]; assume?: { id: string; effort?: string; value?: number }[] },
    signal?: AbortSignal,
  ): Promise<Estimate> {
    const response = await this.request('/api/tasks/estimate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) throw await failure(response);
    return (await response.json()) as Estimate;
  }

  /** The state of the check job (the check of the vault runs in the hub, not in the page). */
  async checkState(): Promise<CheckJobState> {
    return (await this.json<{ job: CheckJobState }>('/api/tasks/check')).job;
  }

  /** Start the check as a job; a job that runs already is answered instead of a second one. */
  async checkStart(request: { stale?: 'refs'; area?: string } = {}): Promise<CheckJobState> {
    const response = await this.request('/api/tasks/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    if (!response.ok) throw await failure(response);
    return ((await response.json()) as { job: CheckJobState }).job;
  }

  /** The tasks a task needs before it can start, or that wait for it (the engine walks the graph). */
  planFor(id: string, direction: 'needs' | 'unlocks', signal?: AbortSignal): Promise<PlanFor> {
    const path = `/api/tasks/plan_for?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}&direction=${direction}`;
    return this.json<PlanFor>(path, signal ? { signal } : undefined);
  }

  /**
   * The finished tasks of the Backlogs and what they add up to (the engine counts; `since` and `until` are days). `ci`
   * keeps those whose CI state is one of the words (`none`: no `ci` written; capability `finished_ci`).
   */
  finished(query: FinishedQuery, signal?: AbortSignal): Promise<Finished> {
    const parts = Object.entries(query)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) =>
        // a list goes as its words joined by dots (`ci=pending.red`): a query value of the hub is plain text, no comma
        Array.isArray(value)
          ? `${key}=${value.map((v) => encodeURIComponent(String(v))).join('.')}`
          : `${key}=${encodeURIComponent(String(value)).replace(/%2F/gi, '/')}`,
      );
    const path = `/api/tasks/finished${parts.length > 0 ? `?${parts.join('&')}` : ''}`;
    return this.json<Finished>(path, signal ? { signal } : undefined);
  }

  /**
   * What was created and finished per day or week of a window, from the files alone (capability `activity`): asked
   * once per filter and window and played back by the page (the time travel), never once per frame.
   */
  /** The short report of a span in seconds since 1970 (`brief.ts` reads the answer). */
  brief(since: number, until: number, signal?: AbortSignal): Promise<unknown> {
    return this.json<unknown>(`/api/tasks/brief?since=${since}&until=${until}`, { signal });
  }

  /** Say whose commits an address is, for the short report. */
  async setBriefMine(address: string, mine: boolean): Promise<void> {
    await this.postJson('/api/tasks/brief/mine', { address, mine });
  }

  /** The commits of the person in the repos of the tiles (`repoCommits.ts` reads the answer). */
  repoCommits(since: string, until: string, signal?: AbortSignal): Promise<unknown> {
    return this.json<unknown>(`/api/tasks/repos/commits?since=${since}&until=${until}`, { signal });
  }

  activity(query: ActivityQuery, signal?: AbortSignal): Promise<Activity> {
    const path = withQuery('/api/tasks/activity', query);
    return this.json<Activity>(path, signal ? { signal } : undefined);
  }

  /** What each machine did in a window and what is claimed on it (capability `machines`). Not for a phone. */
  machines(query: { since?: string; until?: string }, signal?: AbortSignal): Promise<Machines> {
    const path = withQuery('/api/tasks/machines', query);
    return this.json<Machines>(path, signal ? { signal } : undefined);
  }

  /** The figures of the overview over time, one point per day or week (the engine keeps the series). */
  history(
    query: { area?: string; since?: string; until?: string; resolution?: 'day' | 'week' },
    signal?: AbortSignal,
  ): Promise<History> {
    const path = withQuery('/api/tasks/history', query);
    return this.json<History>(path, signal ? { signal } : undefined);
  }

  /** What the parked tasks wait for: per `waits_for` key the number of tasks and their areas (the engine counts). */
  waits(area?: string): Promise<Waits> {
    const query = area === undefined ? '' : `?area=${encodeURIComponent(area)}`;
    return this.json<Waits>(`/api/tasks/waits${query}`);
  }

  /**
   * The open tasks of an area in the order to work through them, each with the reason for its place, and apart what
   * cannot be started (capability `work_order`). The order is the engine's, computed on each call.
   */
  workOrder(
    query: { area: string; variant?: 'default' | 'quick'; first_plan?: string; actor?: 'cdx' | 'me' | 'pair' | 'none' },
    signal?: AbortSignal,
  ): Promise<WorkOrder> {
    const parts = Object.entries(query)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`);
    return this.json<WorkOrder>(`/api/tasks/work_order?${parts.join('&')}`, signal ? { signal } : undefined);
  }

  /** The open plans side by side (capability `plan_compare`): every figure is the engine's. */
  planCompare(signal?: AbortSignal): Promise<PlanCompare> {
    return this.json<PlanCompare>('/api/tasks/plan_compare', signal ? { signal } : undefined);
  }

  /** How one plan grew, day by day (capability `plan_history`); the engine reads the git history, up to 4 s. */
  planHistory(id: string, signal?: AbortSignal): Promise<PlanHistory> {
    const path = `/api/tasks/plan_history?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`;
    return this.json<PlanHistory>(path, signal ? { signal } : undefined);
  }

  /** Where the releases of the plans and projects stand (capability `release_state`): every state is the engine's. */
  releaseState(signal?: AbortSignal): Promise<ReleaseState> {
    return this.json<ReleaseState>('/api/tasks/release_state', signal ? { signal } : undefined);
  }

  /** Has the engine ask `origin` for the claims of other machines (capability `claims_refresh`): how fresh they are. */
  claimsRefresh(): Promise<ClaimsRefresh> {
    return this.json<ClaimsRefresh>('/api/tasks/claims_refresh');
  }

  /**
   * The open learning paths with their progress, no tree (capability `paths`); with `includeDone` the finished ones
   * too, and the finished projects a requirement names (capability `requires`).
   */
  paths(signal?: AbortSignal, includeDone = false): Promise<Paths> {
    return this.json<Paths>(includeDone ? '/api/tasks/paths?include_done=1' : '/api/tasks/paths', signal ? { signal } : undefined);
  }

  /** For every running learning path the next points to learn (capability `learn_next`; the engine chooses). */
  learnNext(query: LearnNextQuery = {}, signal?: AbortSignal): Promise<LearnNext> {
    return this.json<LearnNext>(`/api/tasks/learn_next${learnQuery(query)}`, signal ? { signal } : undefined);
  }

  /** The notes, links and images of the learning points of all paths (capability `learn_notes`; the engine searches). */
  learnNotes(query: LearnNotesQuery = {}, signal?: AbortSignal): Promise<LearnNotes> {
    return this.json<LearnNotes>(`/api/tasks/learn_notes${learnQuery(query)}`, signal ? { signal } : undefined);
  }

  /** The evidence of all learning paths (capability `learn_evidence`). */
  learnEvidence(query: LearnEvidenceQuery = {}, signal?: AbortSignal): Promise<LearnEvidence> {
    return this.json<LearnEvidence>(`/api/tasks/learn_evidence${learnQuery(query)}`, signal ? { signal } : undefined);
  }

  /** The questions of the self checks one by one, those due or with `all` every one (capability `learn_questions`). */
  learnQuestions(query: LearnQuestionsQuery = {}, signal?: AbortSignal): Promise<LearnQuestions> {
    return this.json<LearnQuestions>(`/api/tasks/learn_questions${learnQuery(query)}`, signal ? { signal } : undefined);
  }

  /** The series of the learning figures over a window (capability `learn_history`). */
  learnHistory(query: LearnHistoryQuery = {}, signal?: AbortSignal): Promise<LearnHistory> {
    return this.json<LearnHistory>(`/api/tasks/learn_history${learnQuery(query)}`, signal ? { signal } : undefined);
  }

  /** The decisions of the sessions (capability `decisions`); `since` as the engine reads it (`30m`, `8h`, `2d`). */
  decisions(query: { area?: string; since?: string } = {}, signal?: AbortSignal): Promise<Decisions> {
    const params = new URLSearchParams(query).toString();
    return this.json<Decisions>(`/api/tasks/decisions${params ? `?${params}` : ''}`, signal ? { signal } : undefined);
  }

  /** The fields of knowledge with their stages and the scale (capability `competences`). */
  competences(query: { area?: string; areas?: string } = {}, signal?: AbortSignal): Promise<Competences> {
    return this.json<Competences>(`/api/tasks/competences${learnQuery(query)}`, signal ? { signal } : undefined);
  }

  /**
   * The open learning paths with every line of `## Level` of each (capability `paths_levels`); with `includeDone` the
   * finished ones too (capability `requires`): their badges are earned, their rewards may be open.
   */
  pathsWithLevels(signal?: AbortSignal, includeDone = false): Promise<Paths> {
    return this.json<Paths>(includeDone ? '/api/tasks/paths?include_done=1&levels=1' : '/api/tasks/paths?levels=1', signal ? { signal } : undefined);
  }

  /** Whether takt on the PC of the hub can open a recording; a hub without the route says so with its refusal. */
  taktAvailable(signal?: AbortSignal): Promise<{ available: boolean }> {
    return this.json<{ available: boolean }>('/api/tasks/takt', signal ? { signal } : undefined);
  }

  /** Open the recording `file` (below `assets/` of the container) in takt at `atMs` milliseconds. */
  openInTakt(kind: AssetOwner, id: string, file: string, atMs: number): Promise<void> {
    return this.vaultPost('/api/tasks/takt', { kind, id, file, at_ms: atMs });
  }

  /** The recordings of an item with their chapters (capability `chapters`); the id is the item's, whatever its kind. */
  chapters(id: string, signal?: AbortSignal): Promise<ChaptersDocument> {
    const path = `/api/tasks/chapters?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`;
    return this.json<ChaptersDocument>(path, signal ? { signal } : undefined);
  }

  /** One learning path with its tree, a flat list in document order (capability `path`). */
  path(id: string, signal?: AbortSignal): Promise<PathDocument> {
    const path = `/api/tasks/path?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`;
    return this.json<PathDocument>(path, signal ? { signal } : undefined);
  }

  /** The milestones of the vault or of an area, each with its progress (`tasks.milestones`, capability `milestones`). */
  milestones(query: { area?: string }, signal?: AbortSignal): Promise<Milestones> {
    return this.json<Milestones>(this.listPath('milestones', query), signal ? { signal } : undefined);
  }

  /** One milestone with its members and its history (`tasks.milestone`, capability `milestone`). */
  milestone(id: string, signal?: AbortSignal): Promise<MilestoneDocument> {
    return this.json<MilestoneDocument>(this.listPath('milestone', { id }), signal ? { signal } : undefined);
  }

  /** The learning tree of an open task, the section `## Lernpunkte` of its file (capability `task_tree`). */
  taskTree(id: string, signal?: AbortSignal): Promise<TaskTree> {
    const path = `/api/tasks/task_tree?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}`;
    return this.json<TaskTree>(path, signal ? { signal } : undefined);
  }

  /** Where the areas hang together: the links between the open tasks of different areas. */
  links(): Promise<Links> {
    return this.json<Links>('/api/tasks/links');
  }

  /** The text of a snapshot a test-sheet block names (`<repo>/TESTS/__snapshots__/<path>.snap`); the hub reads it. */
  async sheetSnapshot(name: string, signal?: AbortSignal): Promise<string> {
    const doc = await this.json<{ text: string }>(`/api/tasks/sheet_snap?name=${encodeURIComponent(name).replace(/%2F/gi, '/')}`, signal ? { signal } : undefined);
    return doc.text;
  }

  /**
   * What finishing a task would do, and the token `done` needs. `by`: the name a claim of the person's own runs under (else
   * the engine takes it for somebody else's and refuses); the signs of such a name stand in a query as they are.
   */
  donePreview(id: string, by = ''): Promise<DonePreview> {
    const path = `/api/tasks/done_preview?id=${encodeURIComponent(id).replace(/%2F/gi, '/')}${by === '' ? '' : `&by=${by}`}`;
    return this.json<DonePreview>(path);
  }
}

/** The query of `learnNext`: an area, one path, a machine, the points per path (1..20). */
export interface LearnNextQuery {
  area?: string;
  path?: string;
  machine?: 'private' | 'workstation' | 'wsl';
  n?: number;
}

/** The query of `learnNotes`: the search text (`q`), a kind, an area, one path, the finished paths too, a limit. */
export interface LearnNotesQuery {
  q?: string;
  kind?: 'note' | 'link' | 'image';
  area?: string;
  /** Several areas or area groups joined by `/` (no area name holds one). */
  areas?: string;
  path?: string;
  include_done?: boolean;
  limit?: number;
}

/** The query of `learnEvidence`: a competence (its id), an area, one path, the finished paths too. */
export interface LearnEvidenceQuery {
  competence?: string;
  area?: string;
  /** Several areas or area groups joined by `/` (no area name holds one). */
  areas?: string;
  path?: string;
  include_done?: boolean;
}

/** The query of `learnQuestions`: an area, one path, every question instead of the due ones. */
export interface LearnQuestionsQuery {
  area?: string;
  /** Several areas or area groups joined by `/` (no area name holds one). */
  areas?: string;
  path?: string;
  all?: boolean;
}

/** The query of `learnHistory`: a window of days, its step, an area, one path. */
export interface LearnHistoryQuery {
  since?: string;
  until?: string;
  step?: 'day' | 'week' | 'month';
  area?: string;
  /** Several areas or area groups joined by `/` (no area name holds one). */
  areas?: string;
  path?: string;
}

/**
 * The query string of a read of the tab "Lernpläne": every value escaped (the search text may hold anything), a flag as
 * `1`, an absent, false or empty value left out; '' without any.
 */
export function learnQuery(query: object): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(query) as [string, unknown][]) {
    if (value === undefined || value === false || value === '') continue;
    const text = value === true ? '1' : String(value);
    const escaped = encodeURIComponent(text);
    // An id keeps its slash (a plain value of the hub); the search text stays escaped as a whole.
    parts.push(`${key}=${key === 'q' ? escaped : escaped.replace(/%2F/gi, '/')}`);
  }
  return parts.length === 0 ? '' : `?${parts.join('&')}`;
}
