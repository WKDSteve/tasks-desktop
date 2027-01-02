<script lang="ts">
  // The hour grid of the calendar for a week (seven columns) and a day (one, wider: place, link, participants in the
  // block), concept 7.3. Meetings are blocks in their length; overlapping ones stand side by side with a sign; all-day
  // meetings and the tasks with a date are in the bar above. A drag moves a meeting (`meeting_set` on the version the
  // grid showed), the lower edge changes its length, a drag over empty time opens the form with that time; the keys do
  // the same without a pointer. The page lays out and writes; whether a time is valid is the engine's word. It is
  // loaded when the week or the day is first shown (the main chunk has a budget). As the day plan of Worktime
  // (`makes="time"`) empty time makes a calendar entry instead: a click the quarter hour, a drag the quarter hours it
  // covers, both in the form of the entry. The events of other calendars (`foreignOf`) have a lane of their own on the
  // right: shown only, a click opens their details.
  import { tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { parseDate, type Mark } from '../lib/calendar';
  import type { MeetingEntry, TimeEntryItem, TimeSum } from '../lib/contract';
  import { liveEnd, openParts, openStartParts, runningAt, runningForm, spanParts } from '../lib/timeEnd';
  import DurationMark from './DurationMark.svelte';
  import { foreignOf } from '../lib/foreignCalendars.svelte';
  import { foreignLabel, foreignTexts } from '../lib/foreignTexts';
  import ForeignChip from './ForeignChip.svelte';
  import ForeignLink from './ForeignLink.svelte';
  import SourceIcon from './SourceIcon.svelte';
  import { carriedMarks, carriedWords } from '../lib/carried';
  import { drawnEnd, emptyForm, formOf, hoursText, isOpen, layoutEntries, lineAbove, spanWords, sumsOf, type PlacedEntry, type TimeLayout, type TimeNear } from '../lib/timeEntries';
  import { coverWords } from '../lib/coverWords';
  import { entryColour, isStudy, markOf as typeMark, typeWords, workMinutes } from '../lib/timeTypes';
  import { lineOf, minDrawnMinutes, openLineMinutes, pxPerHour, stepOf } from '../lib/gridStep';
  import { calendarGrid } from '../lib/calendarGrid.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { joinLink } from '../lib/meetingLink';
  import { wallTime } from '../lib/meetings';
  import { markHidden } from '../lib/text';
  import {
    allDayByDay,
    blocksByDay,
    createRange,
    DAY_MIN,
    dragged,
    durationText,
    hhmm,
    laneWidth,
    movePatch,
    nowOnGrid,
    placeSign,
    leastLength,
    quarterRange,
    snap,
    SNAP_MIN,
    VISIBLE_FROM,
    VISIBLE_TO,
    type Block,
    type DragKind,
  } from '../lib/timeGrid';
  import { addDays } from '../lib/calendar';
  import { originalTime, type LocalMeeting } from '../lib/zones';
  import MeetingThumb from './MeetingThumb.svelte';
  import { seriesNote } from '../lib/series';
  import { everyVisibleMinute } from '../lib/minuteTick';

  let {
    app,
    days,
    meetings,
    marks,
    time = { allDay: new Map(), timed: new Map() },
    timeSums = [],
    studyMinutes = new Map(),
    timeItems = null,
    makes = 'meeting',
    opensAt,
  }: {
    app: App;
    days: string[];
    meetings: MeetingEntry[];
    marks: Map<string, Mark[]>;
    /** The calendar entries that are no meetings, laid out (`layoutEntries`); none: the layer is off. */
    time?: TimeLayout;
    timeSums?: TimeSum[];
    /** The minutes of private study time per day, which are no work time: a sum of their own. */
    studyMinutes?: ReadonlyMap<string, number>;
    /** The entries of the days on view whatever type the filter shows, the study time shown among them, for the form to join its neighbours; none: the form asks. */
    timeItems?: readonly TimeEntryItem[] | null;
    /** What a click or a drag over empty time makes: a meeting (the calendar) or a calendar entry (the day plan). */
    makes?: 'meeting' | 'time';
    /** The minute of the day on top when the grid first shows, whatever the time now (the day plan: office hours). */
    opensAt?: number;
  } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  /** The pixels of a minute: the grid zooms with its step (`gridStep.pxPerHour`, 0.8 in the grid of a quarter hour). */
  const PX_PER_MIN = $derived(pxPerHour(calendarGrid(app)) / 60);
  /** The shortest span a block is drawn with at this zoom: one line of text. */
  const least = $derived(minDrawnMinutes(calendarGrid(app)));
  /** The height of an open entry, in minutes: one line at its known edge. */
  const openLine = $derived(openLineMinutes(calendarGrid(app)));
  const HOURS = Array.from({ length: 24 }, (_, h) => h);
  /** A drag shorter than this many pixels is a click. */
  const DRAG_PX = 5;

  const single = $derived(days.length === 1);
  /** The step of the grid chosen for the vault (`gridStep`); null: whole days, the time of a block stays. */
  const step = $derived(stepOf(calendarGrid(app)));
  const byDay = $derived(step === null);
  const blocks = $derived(blocksByDay(meetings, days, least));
  const allDay = $derived(allDayByDay(meetings, days));
  const canMove = $derived(app.can('meeting_ops') && !app.readOnly && !app.locked);
  const weekday = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' }));
  const longDay = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }));
  const nameOf = (day: string, long = false): string => (long ? longDay : weekday).format(parseDate(day) ?? new Date());

  // The lane of the calendar entries: the left part of a column that has some, the meetings beside it. The plan of
  // Worktime has no meetings: there it is the whole column, up to the lane of the other calendars.
  const laneOf = (day: string): string => {
    if (makes === 'time') return 'calc(100% - var(--foreign, 0%))';
    // an entry dragged over a day without one opens the lane there, as it will stand after the drop
    return draggedOver(day, false) || timedOn(day, false) ? laneWidth(Math.max(1, ...(time.timed.get(day) ?? []).filter((p) => !isOpen(p.entry)).map((p) => p.cols))) : '0%';
  };
  const timedOn = (day: string, open: boolean): boolean => (time.timed.get(day) ?? []).some((p) => isOpen(p.entry) === open);
  const draggedOver = (day: string, open: boolean): boolean => entryDrag !== null && entryDrag.moved && entryDrag.day === day && entryDrag.open === open;
  // The open entries stand on the right (Stefan's wish of 2026-12-18), left of the other calendars. In the calendar that
  // part of the column is theirs on a day that has one, as the lanes are; in the plan of Worktime only an ended entry
  // beside one leaves it to them (`beside`), the others keep the whole column.
  const openLaneOf = (day: string): string => {
    if (!draggedOver(day, true) && !timedOn(day, true)) return '0%';
    if (makes === 'time') return 'calc((100% - var(--foreign, 0%)) * 0.4)';
    return blocksOnDay(day).length > 0 ? '22%' : '30%';
  };
  /** Where an entry stands in its column: an ended one in the lane, an open one at the right. */
  function across(p: PlacedEntry): { left: string; width: string } {
    if (isOpen(p.entry)) return openAcross(p.col, p.cols);
    const lane = makes === 'time' && p.beside === true ? '(var(--lane) - var(--open-lane))' : 'var(--lane)';
    return { left: `calc(${lane} * ${p.col / p.cols})`, width: `calc(${lane} / ${p.cols} - 2px)` };
  }
  const openAcross = (col: number, cols: number): { left: string; width: string } => ({
    left: `calc(100% - var(--foreign, 0%) - var(--open-lane) * ${1 - col / cols})`,
    width: `calc(var(--open-lane) / ${cols} - 2px)`,
  });
  // The lane of the other calendars: the right part of a column that has some, wider where no meeting needs the room.
  const foreign = untrack(() => foreignOf(app));
  const foreignLayout = $derived(layoutEntries(foreign.shown, days, undefined, least));
  /** How tall a block has to be, in px, for its link to stand in it below a line of its text. */
  const LINK_FITS = 44;
  const foreignLaneOf = (day: string): string => ((foreignLayout.timed.get(day)?.length ?? 0) === 0 ? '0%' : blocksOnDay(day).length > 0 ? '22%' : '40%');
  const typeName = (type: string): string => typeWords(app.timeBook, type, app.lang, t('time.type.unknown'));
  /** The mark of a type (a letter that tells the types of one colour apart), none for the plain ones. */
  const markOf = (type: string): string => typeMark(app.timeBook, type, (x) => t(`time.mark.${x}` as Key));
  const entryLabel = (e: TimeEntryItem): string => {
    const what = e.reason ? `${typeName(e.type)} (${t(`time.reason.${e.reason}` as Key)})` : typeName(e.type);
    const when = e.all_day ? t('time.form.all_day') : spanWords(e, t('time.open'), t('time.open_start'));
    return [isStudy(e) ? t('time.study') : '', what, when, e.title, e.edited ? t('time.edited') : '', ...carriedWords(e, t)].filter((x) => x !== '').join(' · ');
  };
  const near = (study: boolean): TimeNear | null => (timeItems === null ? null : { days, items: timeItems.filter((x) => isStudy(x) === study), study });
  const openEntry = (e: TimeEntryItem): void => app.openTimeEntry(formOf(e), e, near(isStudy(e)));
  /** The marks before the text of an entry: that it has a note or attachments, that it is study time, and its type. */
  const marksOf = (e: TimeEntryItem): string => [...carriedMarks(e), isStudy(e) ? t('time.mark.study') : '', markOf(e.type)].map((m) => (m === '' ? '' : `${m} `)).join('');
  /** The sums under the name of a day: in a week the work only, in a day every type. */
  const sumsShown = (day: string): TimeSum[] => {
    const all = sumsOf(timeSums, day, app.timeBook);
    if (single) return all;
    // the types that count as work time (the engine's flag per type) are one line, "Work"
    const minutes = workMinutes(app.timeBook, all);
    return minutes > 0 ? [{ date: day, type: 'work', minutes, days: 0, count: 0 }] : all.filter((x) => x.type === 'work');
  };
  /** The sums under the name of a day as text, the study time last. */
  const sumWords = (day: string): string => {
    const study = studyMinutes.get(day) ?? 0;
    return [...sumsShown(day).map(sumText), ...(study > 0 ? [t('time.sum.minutes', { type: t('time.study'), hours: hoursText(study) })] : [])].join(' · ');
  };
  const sumText = (x: TimeSum): string =>
    x.minutes > 0
      ? t('time.sum.minutes', { type: typeName(x.type), hours: hoursText(x.minutes) })
      : t('time.sum.days', { type: typeName(x.type), n: x.days });
  // An entry begun and not yet ended says so: a range that holds now by a dashed lower edge, an open one as it is drawn.
  const running = (p: PlacedEntry): boolean => runningAt(p.entry, nowAt);
  // What of an entry does not count, as the engine said (`covered`, `counted`), with the entries over it named.
  const coverText = (e: TimeEntryItem): string =>
    coverWords(e, timeItems ?? [...time.timed.values()].flat().map((p) => p.entry), t, (x) => typeName(x.type), app.timeBook);
  /**
   * What counts of a partly covered entry and its whole length, both the engine's, for the text of its block. None for a
   * covered one (the hatching says that nothing counts) and for one being dragged (its length is the drag's).
   */
  const partOf = (p: PlacedEntry, cover: string): { counted: number; minutes: number } | undefined => {
    const { covered, counted, minutes } = p.entry;
    if (cover === '' || covered === true || counted === undefined || (entryDrag?.moved && entryDrag.id === p.entry.id)) return undefined;
    return { counted, minutes };
  };
  const placedLabel = (p: PlacedEntry, cover: string): string =>
    [entryLabel(p.entry), running(p) ? t('time.running') : '', cover].filter((x) => x !== '').join(' · ');

  // The line of now moves on every minute.
  let minute = $state(0);
  const nowAt = $derived((void minute, wallTime(app.nowMs())));
  // A minute is the finest step the line has; a hidden tab does not move it, and shows the right minute when it is back.
  $effect(() => everyVisibleMinute(() => (minute += 1)));
  const now = $derived(nowOnGrid(nowAt));

  // The grid shows 07:00 on top (or the hour before now, when today is shown and now is outside 07:00 to 20:00; or
  // `opensAt`, when given); the rest is a scroll away. Another zoom keeps the minute on top where it was, and the line of
  // now in view when it was.
  let scroller = $state<HTMLElement | null>(null);
  let shownAt = 0;
  $effect(() => {
    const el = scroller;
    const px = PX_PER_MIN;
    if (!el) return;
    if (shownAt === 0) {
      const from = opensAt;
      const today = from === undefined && days.includes(now.day) && (now.minutes < VISIBLE_FROM || now.minutes > VISIBLE_TO);
      el.scrollTop = (from ?? (today ? Math.max(0, now.minutes - 60) : VISIBLE_FROM)) * px;
    } else if (shownAt !== px) {
      const from = el.scrollTop / shownAt;
      const to = from + el.clientHeight / shownAt;
      const nowSeen = days.includes(now.day) && now.minutes >= from && now.minutes <= to;
      el.scrollTop = from * px;
      // a deeper zoom shows fewer minutes: now stays in view, a third from the top
      if (nowSeen && (now.minutes * px < el.scrollTop || now.minutes * px > el.scrollTop + el.clientHeight)) {
        el.scrollTop = Math.max(0, now.minutes * px - el.clientHeight / 3);
      }
    }
    shownAt = px;
  });

  /** A meeting on its way: where the drag would put it. */
  let drag = $state<{ id: string; kind: DragKind; day: string; start: number; end: number; moved: boolean } | null>(null);
  /** A new meeting on its way: the range dragged over empty time. */
  let sketch = $state<{ day: string; from: number; to: number } | null>(null);
  let suppressClick = false;

  const top = (minutes: number): number => minutes * PX_PER_MIN;

  /** Where a block is drawn in its own column: where the drag put it, when that is still the same day. */
  function placed(b: Block): { start: number; end: number } {
    return drag !== null && drag.moved && drag.id === b.meeting.id && drag.day === b.day ? { start: drag.start, end: drag.end } : { start: b.start, end: b.end };
  }
  const blocksOnDay = (day: string): Block[] => blocks.get(day) ?? [];

  const lengthOf = (b: Pick<Block, 'start' | 'end'>): number => b.end - b.start;

  function columnAt(x: number, y: number): string | null {
    for (const el of document.elementsFromPoint(x, y)) {
      if (el instanceof HTMLElement && el.dataset.col) return el.dataset.col;
    }
    return null;
  }

  // A meeting is picked up by its body (move) or its lower edge (length).
  let origin = { x: 0, y: 0 };
  function down(event: PointerEvent, b: Block, kind: DragKind): void {
    if (!canMove || b.clipped || event.button !== 0 || app.saving) return;
    if (kind === 'resize') event.stopPropagation();
    origin = { x: event.clientX, y: event.clientY };
    drag = { id: b.meeting.id, kind, day: b.day, start: b.start, end: b.end, moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }
  function move(event: PointerEvent, b: Block): void {
    if (drag === null || drag.id !== b.meeting.id) return;
    const dy = event.clientY - origin.y;
    if (!drag.moved && Math.abs(dy) < DRAG_PX && Math.abs(event.clientX - origin.x) < DRAG_PX) return;
    const day = drag.kind === 'move' ? (columnAt(event.clientX, event.clientY) ?? b.day) : b.day;
    if (byDay && drag.kind === 'resize') return;
    const span = byDay ? { start: b.start, end: b.end } : dragged(b, drag.kind, dy / PX_PER_MIN, step ?? SNAP_MIN);
    drag = { ...drag, day, ...span, moved: true };
  }
  async function up(event: PointerEvent, b: Block): Promise<void> {
    const now = drag;
    drag = null;
    if (now === null || now.id !== b.meeting.id || !now.moved) return;
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    if (event.type === 'pointercancel') return;
    if (now.day === b.day && now.start === b.start && now.end === b.end) return;
    await put(b.meeting, now.day, now.start, now.end - now.start);
  }
  async function put(m: MeetingEntry, day: string, start: number, length: number): Promise<void> {
    // the grid draws this machine's time; a meeting of a zone gets the time back in its own zone
    const ok = await app.moveMeeting(m, movePatch(day, start, length, m.tz));
    if (ok) {
      await tick();
      root?.querySelector<HTMLElement>(`[data-meeting="${m.id}"] .open`)?.focus();
    }
  }
  function open(m: MeetingEntry): void {
    if (suppressClick) return;
    app.openMeeting(m.id);
  }

  let root = $state<HTMLElement | null>(null);
  /** Shift with the arrows moves by a step of the grid or a day, Ctrl+Shift with up and down changes the length. */
  function key(event: KeyboardEvent, b: Block): void {
    // A meeting over midnight is moved on its page: the block holds only the part of this day (`Block.clipped`).
    if (!canMove || b.clipped || !event.shiftKey || event.altKey || event.metaKey || app.saving) return;
    const k = event.key;
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) return;
    event.preventDefault();
    if (event.repeat) return;
    // the grid of whole days: up and down change nothing, the time of a meeting stays
    const by = step ?? 0;
    const vertical = k === 'ArrowUp' ? -by : k === 'ArrowDown' ? by : 0;
    if (event.ctrlKey) {
      if (vertical === 0) return;
      const end = Math.min(DAY_MIN, Math.max(b.start + leastLength(by), snap(b.end + vertical, by)));
      void put(b.meeting, b.day, b.start, end - b.start);
      return;
    }
    const days = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0;
    if (days === 0 && vertical === 0) return;
    const span = vertical === 0 ? { start: b.start } : dragged(b, 'move', vertical, by);
    void put(b.meeting, days === 0 ? b.day : addDays(b.day, days), span.start, lengthOf(b));
  }

  // Empty time: a drag over it makes a meeting (the form opens with that time), a double click one of an hour.
  function minutesAt(event: PointerEvent | MouseEvent, col: HTMLElement): number {
    return (event.clientY - col.getBoundingClientRect().top) / PX_PER_MIN;
  }
  // Calendar entries move like meetings (Stefan's wish of 2026-12-14): the body moves (to another day of the week too),
  // the lower edge changes the length, Shift with the arrows moves by a step of the grid or a day, Ctrl+Shift with up and
  // down changes the length. Each goes through the write of the form (`time_set` on the version read; another day is
  // `time_add` and `time_remove`), whose inverse is the Undo of the toast; a refusal is said and the entry stays.
  const canMoveTime = $derived(app.canEditTime && !app.locked);
  let entryDrag = $state<{ id: string; kind: DragKind; open: boolean; day: string; start: number; end: number; moved: boolean } | null>(null);
  // An open entry has one known edge, its beginning (capability `time_open_entries`) or its end (`time_open_start`): it is
  // drawn there, one line high, however long it runs, and only that edge moves. It has no lower edge to pull and no key
  // for its length: the other edge is set by "End now" (a missing end) and in its form.
  const openEnd = (start: number): number => drawnEnd(start, start, openLine);
  /** Where an entry is drawn: where the drag put it, when that is still the same day. */
  function placedEntry(p: PlacedEntry): { start: number; end: number } {
    const d = entryDrag;
    if (d !== null && d.moved && d.id === p.entry.id && d.day === p.entry.date) return { start: d.start, end: d.end };
    if (p.entry.open_start === true) return { start: lineAbove(p.end, openLine), end: p.end };
    return { start: p.start, end: p.entry.open === true ? openEnd(p.start) : p.end };
  }
  /** The minute an open entry begun at `start` has come to (now), or null where nothing runs. */
  function runTo(p: PlacedEntry, start: number): number | null {
    const to = liveEnd(p.entry, start, start, nowAt);
    return to > start ? to : null;
  }
  /** The span of `p` moved by `delta` minutes; of an open entry only the known edge counts. */
  function movedSpan(p: PlacedEntry, delta: number, by: number): { start: number; end: number } {
    if (p.entry.open_start === true) {
      const end = Math.min(DAY_MIN, Math.max(leastLength(by), snap(p.end + delta, by)));
      return { start: lineAbove(end, openLine), end };
    }
    if (p.entry.open !== true) return dragged(p, 'move', delta, by);
    const { start } = dragged({ start: p.start, end: p.start + leastLength(by) }, 'move', delta, by);
    return { start, end: openEnd(start) };
  }
  function entryDown(event: PointerEvent, p: PlacedEntry, kind: DragKind): void {
    event.stopPropagation();
    if (!canMoveTime || event.button !== 0 || app.saving || (byDay && kind === 'resize')) return;
    origin = { x: event.clientX, y: event.clientY };
    entryDrag = { id: p.entry.id, kind, open: isOpen(p.entry), day: p.entry.date, ...placedEntry(p), moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }
  function entryMove(event: PointerEvent, p: PlacedEntry): void {
    if (entryDrag === null || entryDrag.id !== p.entry.id) return;
    const dy = event.clientY - origin.y;
    if (!entryDrag.moved && Math.abs(dy) < DRAG_PX && Math.abs(event.clientX - origin.x) < DRAG_PX) return;
    const day = entryDrag.kind === 'move' ? (columnAt(event.clientX, event.clientY) ?? p.entry.date) : p.entry.date;
    const by = step ?? SNAP_MIN;
    const span = byDay ? {} : entryDrag.kind === 'move' ? movedSpan(p, dy / PX_PER_MIN, by) : dragged(p, entryDrag.kind, dy / PX_PER_MIN, by);
    entryDrag = { ...entryDrag, day, ...span, moved: true };
  }
  async function entryUp(event: PointerEvent, p: PlacedEntry): Promise<void> {
    const now = entryDrag;
    entryDrag = null;
    if (now === null || now.id !== p.entry.id || !now.moved) return;
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    if (event.type === 'pointercancel') return;
    const back = p.entry.open_start === true ? now.end === p.end : now.start === p.start && (now.open || now.end === p.end);
    if (now.day === p.entry.date && back) return;
    await putEntry(p.entry, now.day, now.start, now.end);
  }
  // An open entry stays open (`formOf`), the edge it has not is not written.
  async function putEntry(e: TimeEntryItem, day: string, start: number, end: number): Promise<void> {
    const form = { ...formOf(e), date: day, start: hhmm(start), end: end >= DAY_MIN ? '00:00' : hhmm(end) };
    const ok = await app.saveTimeEntry(form, e);
    // the same day keeps the id; another day gives the entry a new one, and the focus stays on the grid
    if (ok && day === e.date) {
      await tick();
      root?.querySelector<HTMLElement>(`.entry[data-time-entry="${CSS.escape(e.id)}"]`)?.focus();
    }
  }
  function entryKey(event: KeyboardEvent, p: PlacedEntry): void {
    if (!canMoveTime || !event.shiftKey || event.altKey || event.metaKey || app.saving) return;
    const k = event.key;
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) return;
    event.preventDefault();
    if (event.repeat) return;
    const by = step ?? 0;
    const vertical = k === 'ArrowUp' ? -by : k === 'ArrowDown' ? by : 0;
    if (event.ctrlKey) {
      if (vertical === 0 || isOpen(p.entry)) return;
      const end = Math.min(DAY_MIN, Math.max(p.start + leastLength(by), snap(p.end + vertical, by)));
      void putEntry(p.entry, p.entry.date, p.start, end);
      return;
    }
    const days = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0;
    if (days === 0 && vertical === 0) return;
    const span = vertical === 0 ? { start: p.start, end: p.end } : movedSpan(p, vertical, by);
    void putEntry(p.entry, days === 0 ? p.entry.date : addDays(p.entry.date, days), span.start, span.end);
  }
  const openEntryOf = (e: TimeEntryItem): void => {
    if (!suppressClick) openEntry(e);
  };

  const canSketch = $derived(makes === 'time' ? app.canEditTime : app.canMakeMeetings);
  function sketchDown(event: PointerEvent, day: string): void {
    if (!canSketch || app.locked || event.button !== 0 || event.target !== event.currentTarget) return;
    const col = event.currentTarget as HTMLElement;
    col.setPointerCapture?.(event.pointerId);
    origin = { x: event.clientX, y: event.clientY };
    const at = minutesAt(event, col);
    sketch = { day, from: at, to: at };
  }
  function sketchMove(event: PointerEvent): void {
    if (sketch === null) return;
    sketch = { ...sketch, to: minutesAt(event, event.currentTarget as HTMLElement) };
  }
  function sketchUp(event: PointerEvent): void {
    const s = sketch;
    sketch = null;
    if (s === null || event.type === 'pointercancel') return;
    const click = Math.abs(event.clientY - origin.y) < DRAG_PX;
    if (makes === 'time') {
      // a click is the step of the grid it falls in, a drag the steps it covers; the end of the day is 00:00 in the
      // field of the form (`formOf`); a move sideways only (a swipe) makes nothing; the grid of whole days: all day
      if (click && Math.abs(event.clientX - origin.x) >= DRAG_PX) return;
      if (byDay) {
        app.openTimeEntry({ ...emptyForm(app.timeArea, s.day), allDay: true });
        return;
      }
      const q = click ? quarterRange(s.from, s.from, step ?? SNAP_MIN) : quarterRange(s.from, s.to, step ?? SNAP_MIN);
      const end = q.end === DAY_MIN ? '00:00' : hhmm(q.end);
      const form = emptyForm(app.timeArea, s.day, hhmm(q.start), end);
      // a drag drew the end, a click names a beginning only
      app.openTimeEntry(click && app.canOpenTime ? runningForm(form, app.today, wallTime(app.nowMs())) : form, null, near(false));
      return;
    }
    if (click) return;
    if (byDay) {
      app.openMeetingForm({ date: s.day, allDay: true });
      return;
    }
    const r = createRange(s.from, s.to, step ?? SNAP_MIN);
    app.openMeetingForm({ date: s.day, time: hhmm(r.start), duration: durationText(r.length) });
  }
  // The row of whole days: a double click on an empty place makes an all-day meeting (the calendar) or calendar entry
  // (the day plan) of that day (Stefan's wish of 2026-12-14: all-day ones can be made everywhere), the form open on it.
  function allDayDouble(event: MouseEvent, day: string): void {
    if (!canSketch || app.locked || event.target !== event.currentTarget) return;
    if (makes === 'time') app.openTimeEntry({ ...emptyForm(app.timeArea, day), allDay: true });
    else app.openMeetingForm({ date: day, allDay: true });
  }
  function sketchDouble(event: MouseEvent, day: string): void {
    // in the day plan the click of the double click made its entry already
    if (makes === 'time' || !canSketch || app.locked || event.target !== event.currentTarget) return;
    if (byDay) {
      app.openMeetingForm({ date: day, allDay: true });
      return;
    }
    const r = createRange(minutesAt(event, event.currentTarget as HTMLElement), minutesAt(event, event.currentTarget as HTMLElement) + 60);
    app.openMeetingForm({ date: day, time: hhmm(r.start), duration: '1h' });
  }
  const sketched = $derived.by(() => {
    if (sketch === null) return null;
    if (byDay) return { start: 0, length: DAY_MIN };
    if (makes === 'meeting') return createRange(sketch.from, sketch.to, step ?? SNAP_MIN);
    const q = quarterRange(sketch.from, sketch.to, step ?? SNAP_MIN);
    return { start: q.start, length: q.end - q.start };
  });

  function label(b: Block): string {
    const place = b.meeting.location ?? '';
    const from = hhmm(b.start);
    const to = hhmm(b.end);
    const text = place !== '' ? t('calendar.block_place', { title: b.meeting.title, from, to, place }) : t('calendar.block', { title: b.meeting.title, from, to });
    const series = seriesNote(app.lang, b.meeting);
    const original = originalTime(b.meeting as LocalMeeting);
    return `${text}${original !== '' ? ` (${original})` : ''}${series !== '' ? `, ${series}` : ''}${b.conflict ? `, ${t('calendar.conflict')}` : ''}${b.meeting.status === 'cancelled' ? `, ${t('calendar.cancelled')}` : ''}`;
  }
  const columns = $derived(`3rem repeat(${days.length}, minmax(0, 1fr))`);
</script>

{#snippet span(start: number, end: number, part?: { counted: number; minutes: number })}
  {@render parts(spanParts(start, end, single, part))}
{/snippet}
{#snippet parts(of: { at: string; length: string })}
  <span class="span" data-span>{of.at}{#if of.length !== ''}{' '}<DurationMark {app} />{of.length}{/if}</span>
{/snippet}

<div class="timegrid" class:day={single} bind:this={root} data-timegrid={single ? 'day' : 'week'} aria-busy={app.saving}>
  <div class="head" style:grid-template-columns={columns}>
    <span></span>
    {#each days as day (day)}
      <h4 class:today={day === app.today} aria-current={day === app.today ? 'date' : undefined} data-head={day}>
        {nameOf(day, single)}
        {#if sumWords(day) !== ''}
          <span class="sums" data-time-sums={day}>{sumWords(day)}</span>
        {/if}
      </h4>
    {/each}
  </div>

  <div class="allday" style:grid-template-columns={columns} role="group" aria-label={t('calendar.allday')}>
    <span class="rowname">{t('calendar.allday')}</span>
    {#each days as day (day)}
      <!-- The double click is a shortcut only: the keyboard makes an all-day one through the form (New, 'All day'). -->
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <ul
        data-allday={day}
        data-hint={canSketch ? t(makes === 'time' ? 'hint.form.calendar.allday_time' : 'hint.form.calendar.allday') : undefined}
        ondblclick={(e) => allDayDouble(e, day)}
      >
        {#each time.allDay.get(day) ?? [] as e (e.id)}
          <li>
            <button type="button" class="chip time {entryColour(app.timeBook, e)}" data-time-entry={e.id} title={entryLabel(e)} onclick={() => openEntry(e)}>
              <span class="sr-only">{entryLabel(e)}</span><span aria-hidden="true">▤ {marksOf(e)}{e.reason ? t(`time.reason.${e.reason}` as Key) : typeName(e.type)}{e.title ? ` · ${e.title}` : ''}</span>
            </button>
          </li>
        {/each}
        {#each foreignLayout.allDay.get(day) ?? [] as e (e.id)}
          <li><ForeignChip {app} event={e} /></li>
        {/each}
        {#each allDay.get(day) ?? [] as m (m.id)}
          <li>
            <button
              type="button"
              class="chip meeting"
              class:cancelled={m.status === 'cancelled'}
              class:virtual={m.virtual === true}
              data-meeting={m.id}
              data-series={m.series}
              onclick={() => app.openMeeting(m.id)}
            >
              <span class="sr-only">{t('calendar.kind.meeting')}: </span><span aria-hidden="true">◷</span>
              {#if m.series}<span aria-hidden="true">↻</span><span class="sr-only">{seriesNote(app.lang, m)}: </span>{/if}
              {markHidden(m.title)}
            </button>
          </li>
        {/each}
        {#each (marks.get(day) ?? []).filter((x) => x.kind !== 'span') as mark (`${mark.task.id}:${mark.kind}`)}
          <li>
            <button type="button" class="chip task" data-task={mark.task.id} onclick={() => app.peek(mark.task.id)}>
              <span class="sr-only">{t('calendar.kind.task')}, {t(`calendar.kind.${mark.kind}` as Key)}: </span><span aria-hidden="true">✓</span>
              {markHidden(mark.task.title)}
            </button>
          </li>
        {/each}
      </ul>
    {/each}
  </div>

  <!-- A region that scrolls takes the focus itself (the arrow keys and Page keys scroll it): a day without an entry has
       nothing else in it to reach by the keyboard (axe: scrollable-region-focusable). -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="scroll" bind:this={scroller} tabindex="0">
    <div class="body" style:grid-template-columns={columns} style:height="{top(DAY_MIN)}px">
      <div class="hours" aria-hidden="true">
        {#each HOURS as h (h)}<span style:top="{top(h * 60)}px">{hhmm(h * 60)}</span>{/each}
      </div>
      {#each days as day (day)}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="col"
          class:today={day === app.today} aria-current={day === app.today ? 'date' : undefined}
          role="group"
          aria-label={t('calendar.hours', { date: nameOf(day, true) })}
          data-col={day}
          style:--lane={laneOf(day)}
          style:--foreign={foreignLaneOf(day)}
          style:--open-lane={openLaneOf(day)}
          style:--row="{top(lineOf(calendarGrid(app)))}px"
          onpointerdown={(e) => sketchDown(e, day)}
          onpointermove={sketchMove}
          onpointerup={sketchUp}
          onpointercancel={sketchUp}
          ondblclick={(e) => sketchDouble(e, day)}
        >
          {#each time.timed.get(day) ?? [] as p (p.entry.id)}
            {@const at = placedEntry(p)}
            {@const x = across(p)}
            {@const cover = coverText(p.entry)}
            <button
              type="button"
              class="entry {entryColour(app.timeBook, p.entry)}"
              class:faint={p.entry.type === 'away' || p.entry.type === 'break' || p.entry.type === 'lunch_break'}
              class:edited={p.entry.edited}
              class:covered={p.entry.covered === true}
              class:partial={cover !== '' && p.entry.covered !== true}
              class:running={running(p)}
              class:unended={isOpen(p.entry)}
              class:movable={canMoveTime}
              class:dragging={entryDrag?.id === p.entry.id && entryDrag.moved && entryDrag.day !== day}
              style:top="{top(at.start)}px"
              style:height="{top(drawnEnd(at.start, at.end, least) - at.start)}px"
              style:left={x.left}
              style:width={x.width}
              title={cover === '' ? placedLabel(p, '') : undefined}
              aria-label={placedLabel(p, cover)}
              data-hint={cover === '' ? undefined : placedLabel(p, cover)}
              data-time-entry={p.entry.id}
              data-covered={p.entry.covered === true ? '' : undefined}
              data-counted={cover === '' ? undefined : p.entry.counted}
              data-running={running(p) ? '' : undefined}
              data-open={p.entry.open === true ? '' : undefined}
              data-open-start={p.entry.open_start === true ? '' : undefined}
              onpointerdown={(e) => entryDown(e, p, 'move')}
              onpointermove={(e) => entryMove(e, p)}
              onpointerup={(e) => void entryUp(e, p)}
              onpointercancel={(e) => void entryUp(e, p)}
              onkeydown={(e) => entryKey(e, p)}
              ondblclick={(e) => e.stopPropagation()}
              onclick={() => openEntryOf(p.entry)}
            >
              <span aria-hidden="true">{marksOf(p.entry)}{#if p.entry.open_start === true}{@render parts(openStartParts(at.end, single))}{:else if p.entry.open === true}{@render parts(openParts(at.start, runTo(p, at.start), single, partOf(p, cover)))}{:else}{@render span(at.start, at.end, partOf(p, cover))}{/if} {p.entry.title || typeName(p.entry.type)}</span>
              {#if canMoveTime && !byDay && !isOpen(p.entry)}
                <span
                  class="edge"
                  role="presentation"
                  data-time-resize={p.entry.id}
                  onpointerdown={(e) => entryDown(e, p, 'resize')}
                  onpointermove={(e) => entryMove(e, p)}
                  onpointerup={(e) => void entryUp(e, p)}
                  onpointercancel={(e) => void entryUp(e, p)}
                ></span>
              {/if}
            </button>
          {/each}
          {#each blocksOnDay(day) as b (b.meeting.id)}
            {@const at = placed(b)}
            {@const link = single ? joinLink(b.meeting.online) : null}
            {#if at}
              <div
                class="block"
                class:conflict={b.conflict}
                class:cancelled={b.meeting.status === 'cancelled'}
                class:virtual={b.meeting.virtual === true}
                class:clipped={b.clipped}
                class:dragging={drag?.id === b.meeting.id && drag.moved && drag.day !== day}
                style:top="{top(at.start)}px"
                style:height="{top(drawnEnd(at.start, at.end, least) - at.start)}px"
                style:left="calc(var(--lane, 0%) + (100% - var(--lane, 0%) - var(--open-lane, 0%) - var(--foreign, 0%)) * {b.col / b.cols} + 1px)"
                style:width="calc((100% - var(--lane, 0%) - var(--open-lane, 0%) - var(--foreign, 0%)) / {b.cols} - 3px)"
                data-meeting={b.meeting.id}
                data-series={b.meeting.series}
              >
                <button
                  type="button"
                  class="open"
                  aria-label={label(b)}
                  title={label(b)}
                  onclick={() => open(b.meeting)}
                  onkeydown={(e) => key(e, b)}
                  onpointerdown={(e) => down(e, b, 'move')}
                  onpointermove={(e) => move(e, b)}
                  onpointerup={(e) => void up(e, b)}
                  onpointercancel={(e) => void up(e, b)}
                >
                  <span class="time" aria-hidden="true">◷ {@render span(at.start, at.end)}{#if b.meeting.series} ↻{/if}{#if b.conflict}<span class="warn" data-conflict> ⚠</span>{/if}</span>
                  <span class="title" aria-hidden="true"><MeetingThumb {app} meeting={b.meeting} size={14} /> {markHidden(b.meeting.title)}</span>
                  {#if single}
                    <span class="more" aria-hidden="true">
                      {#if originalTime(b.meeting as LocalMeeting) !== ''}<span data-original-time>({originalTime(b.meeting as LocalMeeting)})</span>{/if}
                      {#if b.meeting.location}<span>⌖ {b.meeting.location}</span>{/if}
                      {#if b.meeting.online}<span>⧉ {b.meeting.online_service ? t(`meeting.service.${b.meeting.online_service}` as Key) : ''}</span>{/if}
                      {#if (b.meeting.participants?.total ?? 0) > 0}<span>{t('calendar.people', { n: b.meeting.participants.total })}</span>{/if}
                    </span>
                  {:else if placeSign(b.meeting) !== ''}
                    <span class="more" aria-hidden="true">{placeSign(b.meeting)}</span>
                  {/if}
                </button>
                {#if link}<a class="join" href={link} target="_blank" rel="noopener noreferrer">{t('calendar.join')}</a>{/if}
                {#if canMove && !b.clipped && !byDay}
                  <span
                    class="edge"
                    role="presentation"
                    data-resize={b.meeting.id}
                    title={t('calendar.resize', { title: b.meeting.title })}
                    onpointerdown={(e) => down(e, b, 'resize')}
                    onpointermove={(e) => move(e, b)}
                    onpointerup={(e) => void up(e, b)}
                    onpointercancel={(e) => void up(e, b)}
                  ></span>
                {/if}
              </div>
            {/if}
          {/each}
          {#each foreignLayout.timed.get(day) ?? [] as p (p.entry.id)}
            {@const isTaken = foreign.taken.has(p.entry.key)}
            {@const name = foreignLabel(app.lang, p.entry, isTaken)}
            {@const tall = top(drawnEnd(p.start, p.end, least) - p.start)}
            <button
              type="button"
              class="foreign"
              class:taken={isTaken}
              style:top="{top(p.start)}px"
              style:height="{tall}px"
              style:left="calc(100% - var(--foreign, 0%) * {1 - p.col / p.cols})"
              style:width="calc(var(--foreign, 0%) / {p.cols} - 2px)"
              aria-label={name}
              title={name}
              data-foreign-event={p.entry.id}
              aria-keyshortcuts={app.canEditTime ? 't' : undefined}
              onclick={() => (foreign.open = p.entry)}
              onkeydown={(e) => foreign.key(e, p.entry)}
              ondblclick={(e) => e.stopPropagation()}
            >
              <SourceIcon icon={foreign.iconOf(p.entry)} />
              <span aria-hidden="true">{isTaken ? '✓ ' : ''}{@render span(p.start, p.end)} {p.entry.title === '' ? foreignTexts.text(app.lang, 'foreign.untitled') : markHidden(p.entry.title)}</span>
            </button>
            {#if p.entry.link !== null && tall >= LINK_FITS && p.cols <= 2}
              <!-- over the lower corner of the block, where its text seldom reaches; a shorter one has it in its details -->
              <span class="foreign-link" style:top="{top(p.start) + tall - 25}px" style:left="calc(100% - var(--foreign, 0%) * {1 - (p.col + 1) / p.cols} - 28px)">
                <ForeignLink {app} event={p.entry} link={p.entry.link} />
              </span>
            {/if}
          {/each}
          {#if drag !== null && drag.moved && drag.day === day && !blocksOnDay(day).some((b) => b.meeting.id === drag?.id)}
            {@const ghost = drag}
            <div class="block dragging" style:top="{top(ghost.start)}px" style:height="{top(ghost.end - ghost.start)}px" style:left="1px" style:width="calc(100% - 3px)" aria-hidden="true"></div>
          {/if}
          {#if entryDrag !== null && entryDrag.moved && entryDrag.day === day && !(time.timed.get(day) ?? []).some((p) => p.entry.id === entryDrag?.id)}
            {@const ghost = entryDrag}
            {@const x = ghost.open ? openAcross(0, 1) : { left: '0', width: 'calc(var(--lane) - 2px)' }}
            <div class="entry ghost" class:unended={ghost.open} style:top="{top(ghost.start)}px" style:height="{top(ghost.end - ghost.start)}px" style:left={x.left} style:width={x.width} aria-hidden="true" data-time-ghost></div>
          {/if}
          {#if sketch !== null && sketch.day === day && sketched !== null}
            <div class="sketch" style:top="{top(sketched.start)}px" style:height="{top(sketched.length)}px" aria-hidden="true"></div>
          {/if}
          {#if day === now.day}<span class="now" style:top="{top(now.minutes)}px" data-now title={t('calendar.now')}></span>{/if}
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .entry {
    position: absolute;
    overflow: hidden;
    padding: 0 0.2rem;
    border: 1px solid var(--time-color, var(--muted));
    border-left-width: 3px;
    border-radius: 3px;
    background: color-mix(in srgb, var(--time-color, var(--muted)) 16%, var(--surface));
    color: var(--text);
    font: inherit;
    font-size: 0.7rem;
    line-height: 1.2;
    text-align: start;
    cursor: pointer;
    z-index: 1;
  }
  .entry.movable {
    cursor: grab;
    touch-action: none;
  }
  .entry.dragging {
    opacity: 0.4;
  }
  .entry.ghost {
    border-style: dashed;
    pointer-events: none;
  }
  .entry.running {
    border-bottom: 2px dashed var(--time-color, var(--muted));
  }
  .entry.faint {
    border-style: dashed;
    opacity: 0.75;
  }
  /* Open (its end or its beginning is missing): dashed all round and in a colour of its own, its left edge keeps the colour of its type.
     Not called `open`: that is the button of a meeting below, whose `all: unset` took the entry out of its place and laid it
     at the top of the column (2026-12-16 to 2026-12-22). */
  .entry.unended {
    border: 2px dashed var(--time-open);
    border-left: 3px solid var(--time-color, var(--muted));
    background: color-mix(in srgb, var(--time-open) 16%, var(--surface));
    white-space: nowrap;
  }
  .entry.unended.faint:not(.dragging) {
    opacity: 1;
  }
  .entry.edited {
    border-right-style: double;
  }
  /* Covered (the engine counts no minute of it): hatched and dashed, the text stays readable; the label says by what. */
  .entry.covered {
    border-style: dashed;
    border-left-width: 1px;
    color: var(--muted);
    /* not faded as well (a break, an absence): muted text at 0.75 on the stripes falls below 4.5:1 */
    opacity: 1;
    background: repeating-linear-gradient(
      -45deg,
      color-mix(in srgb, var(--time-color, var(--muted)) 14%, var(--surface)) 0 4px,
      var(--surface) 0 8px
    );
  }
  /* Partly covered: only some of its minutes count; a dotted beginning edge, the label says how many. */
  .entry.partial {
    border-left-style: dotted;
  }
  .entry:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }
  /* An event of another calendar: dotted and in no colour of the own entries. */
  .foreign {
    position: absolute;
    overflow: hidden;
    padding: 0 0.2rem;
    border: 1px dotted var(--muted);
    border-left: 3px double var(--muted);
    border-radius: 3px;
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 0.7rem;
    line-height: 1.2;
    text-align: start;
    cursor: pointer;
    z-index: 1;
  }
  /* Already an entry of the person's own, which is drawn beside it: this one steps back. */
  .foreign.taken {
    color: var(--muted);
    background: transparent;
  }
  .foreign-link {
    position: absolute;
    display: flex;
    z-index: 2;
    font-size: 0.8rem;
  }
  .foreign:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }
  .chip.time {
    border-style: dashed;
    border-color: var(--time-color, var(--muted));
  }
  .sums {
    display: block;
    font-weight: normal;
    font-size: 0.72rem;
    color: var(--muted);
  }
  .timegrid {
    display: flex;
    flex-direction: column;
    min-width: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  .head,
  .allday,
  .body {
    display: grid;
  }
  .head h4 {
    margin: 0;
    padding: 0.25rem;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--muted);
    border-left: 1px solid var(--line);
  }
  .head h4.today {
    color: var(--accent);
  }
  .allday {
    border-top: 1px solid var(--line);
    border-bottom: 1px solid var(--line);
    min-height: 1.6rem;
  }
  .rowname {
    font-size: 0.7rem;
    color: var(--muted);
    padding: 0.2rem;
    /* The column of the hours is narrow and the same in the three grids (head, whole days, hours): a long word
       ("Ganztägig") breaks inside it, at a hyphen where the language of the page has one, else where it must. */
    min-width: 0;
    hyphens: auto;
    overflow-wrap: anywhere;
  }
  .allday ul {
    list-style: none;
    margin: 0;
    padding: 0.1rem 0.15rem;
    border-left: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-width: 0;
  }
  .chip {
    width: 100%;
    text-align: left;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.05rem 0.3rem;
    font-size: 0.78rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  .chip.meeting {
    border-color: var(--accent);
  }
  .chip.task {
    border-style: dashed;
  }
  .cancelled {
    text-decoration: line-through;
  }
  /* An occurrence of a series without a file: computed, nothing entered yet. */
  .chip.virtual,
  .block.virtual {
    border-style: dotted;
  }
  .scroll {
    overflow-y: auto;
    height: calc(26 * 24px);
    max-height: 70vh;
    position: relative;
  }
  .body {
    position: relative;
  }
  .hours {
    position: relative;
  }
  .hours span {
    font-variant-numeric: tabular-nums;
    position: absolute;
    right: 0.3rem;
    transform: translateY(-0.5em);
    font-size: 0.7rem;
    color: var(--muted);
  }
  .hours span:first-child {
    transform: none;
  }
  .col {
    position: relative;
    border-left: 1px solid var(--line);
    /* a line at every step of the grid (`--row`, `gridStep.lineOf`) */
    background-image: repeating-linear-gradient(to bottom, transparent 0, transparent calc(var(--row, 24px) - 1px), var(--line) calc(var(--row, 24px) - 1px), var(--line) var(--row, 24px));
    background-size: 100% var(--row, 24px);
    touch-action: pan-y;
  }
  .col.today {
    background-color: color-mix(in srgb, var(--accent) 5%, transparent);
  }
  .block {
    position: absolute;
    border: 1px solid var(--accent);
    border-left-width: 4px;
    border-radius: var(--radius);
    background: var(--surface-2);
    overflow: hidden;
    z-index: 1;
  }
  .block.conflict {
    border-style: solid dashed solid solid;
    border-color: var(--warn);
  }
  .block.dragging {
    opacity: 0.6;
    outline: 2px dashed var(--accent);
    z-index: 3;
    background: var(--surface-2);
  }
  .open {
    all: unset;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    padding: 0.05rem 0.25rem;
    font-size: 0.75rem;
    line-height: 1.2;
    color: var(--text);
    cursor: grab;
    touch-action: none;
  }
  .block.clipped .open {
    cursor: pointer;
  }
  .open:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .time {
    font-variant-numeric: tabular-nums;
    color: var(--muted);
  }
  .warn {
    color: var(--warn);
  }
  .title {
    font-weight: 600;
    overflow: hidden;
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.6rem;
    color: var(--muted);
    overflow: hidden;
  }
  .join {
    position: absolute;
    right: 0.2rem;
    bottom: 0.2rem;
    font-size: 0.75rem;
    color: var(--accent);
  }
  .edge {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 6px;
    cursor: ns-resize;
    touch-action: none;
  }
  .sketch {
    position: absolute;
    left: 1px;
    right: 1px;
    background: color-mix(in srgb, var(--accent) 25%, transparent);
    border: 1px dashed var(--accent);
    pointer-events: none;
    z-index: 2;
  }
  .now {
    position: absolute;
    left: 0;
    right: 0;
    border-top: 2px solid var(--accent);
    z-index: 2;
    pointer-events: none;
  }
  .now::before {
    content: '';
    position: absolute;
    left: -4px;
    top: -5px;
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--accent);
  }
  .day .block .open {
    font-size: 0.85rem;
  }
</style>
