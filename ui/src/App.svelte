<script lang="ts">
  import { onMount, tick, untrack, type Snippet } from 'svelte';
  import { shownMarkIds } from './lib/markDom';
  import type { App, View } from './lib/app.svelte';
  import { logo } from './lib/logo';
  import { matches } from 'appkit-ui/keymap';
  import { areaKeyOf, chordOf, keymap, pressOf } from './lib/keymap';
  import { hasKey, loadViewWords, translate, type Key } from './lib/i18n';
  import Today from './views/Today.svelte';
  import { floating } from './lib/floating';
  import ConflictsButton from './views/ConflictsButton.svelte';
  import { triageKey } from './lib/inbox';
  import { copyText } from './lib/exportDom';
  import Brand from 'appkit-ui/Brand.svelte';
  import { helpItems, type DocEntry } from 'appkit-ui/docs';
  import MenuBar, { type Menu, type MenuItem } from 'appkit-ui/MenuBar.svelte';
  import AreaFilter from './views/AreaFilter.svelte';
  import Palette from './views/Palette.svelte';
  import { DOC_LIST, LICENSE, loadDocs, REPO_URL } from './lib/docs';
  import { scrollByKey } from './lib/scrollKeys';
  import ContextMenu from 'appkit-ui/ContextMenu.svelte';
  import SignOutButton from 'appkit-ui/SignOutButton.svelte';
  import { contextTarget } from 'appkit-ui/contextmenu';
  import { routeHref } from 'appkit-ui/route';
  import { watchWriting } from './lib/writePlace';
  import { installTaskApart } from './lib/taskApart';
  import { typedAhead } from './lib/typedAhead';
  import { createContextRegistry, taskTarget, viewTarget } from './lib/context';
  import { vaultMenuItems, vaultMenuOpened } from './lib/vaultMenu';
  import { learnMenu } from './lib/learnViews';
  import { officeMenu } from './lib/officeViews';
  import { docMenu } from './lib/docViews';
  import { cardsOf, isStatsView } from './lib/statsViews';
  import { familyOf } from './lib/viewFamilies';
  import { timeLayer } from './lib/calendarTime.svelte';
  import FamilyTabs from './views/FamilyTabs.svelte';
  import Shell from 'appkit-ui/Shell.svelte';
  import { ShellState, tabId } from 'appkit-ui/shell';
  import { AREA_ICONS } from './views/AreaIcons.svelte';
  import AreaTabs from './views/AreaTabs.svelte';
  import { pinnedThing } from './lib/areaPins.svelte';
  import { shownThing } from './lib/shownThing';
  import { standsAlone } from './lib/route';
  import { CAPTURE_HIDE_TITLE, isCaptureWindow } from './lib/captureWindow';
  import { areaOf, railOf, startOf, tabsOf, type AreaId } from './lib/shellAreas';
  import { chosenPlan, warningsOf } from './lib/plan';
  import { sideOf, type SideId } from './lib/sideBar';
  import { viewMenu } from 'appkit-ui/viewTabMenu';
  import { viewFacts, VIEW_GROUPS } from './lib/viewTabMenu';
  import { MARKER_PROBLEM } from './lib/marker';
  import HubNotice from './views/HubNotice.svelte';
  import PageStatus from './views/PageStatus.svelte';
  import TaskHead from './views/TaskHead.svelte';
  import Toast from './views/Toast.svelte';
  import Lazy from './views/Lazy.svelte';
  import { moreSections, OPTION_SECTIONS } from './lib/optionSections';
  import { pageTitle } from './lib/pageTitle';
  import { loader, preload } from './views/loader';
  import { resolveFallbackFonts } from './lib/fallbackFonts';
  import { loadAttachBar } from './views/attachLoader';
  import { loadMarkdown } from './views/markdownLoader';
  import { warnBeforeUnload } from 'appkit-ui/unsaved';

  let { app, code }: { app: App; code: string | null } = $props();

  // The shell opens a window on `/?window=capture` for its quick-capture hotkey (lib/captureWindow.ts): the page then
  // shows the capture dialog alone, without the menu, the rail or a view, and tells the shell through the window title
  // when the dialog is done. A browser tab never carries this query.
  const captureWindow = isCaptureWindow(window.location.search);

  const t = (key: Key, params: Record<string, string | number> = {}) =>
    translate(app.lang, key, params);

  let chord = $state(false);
  // The page opened from disk (the web variant): a shortcut can point to its file. Served pages have their own address.
  const fromDisk = location.protocol === 'file:';
  let shortcutOpen = $state(false);
  let installOpen = $state(false);
  // These dialogs are loaded when they are first opened (the main chunk has a budget) and kept from then on (`Lazy`).
  let updateOpen = $state(false);
  // A view of the menu is a link to its place: the browser's context menu (and Shift+click) opens it in a new tab, which
  // takes the session of an open tab. A middle click, Ctrl+click or Ctrl+Enter opens it in a new tab from here, with
  // the session of this one, where the page can open one.
  const apart = (view: View) => ({
    href: routeHref(location, { view }),
    ...(app.canDetach ? { onopennew: () => app.openViewApart(view) } : {}),
  });
  // The list, the board, the views and the inbox: opened often, but Today is what the page starts with. Every view but
  // Today loads on demand (`ui/src/views/startViews.test.ts` fails on one imported statically); the chunks of these come
  // when the page is idle after its start, so that the first open draws them in the frame of their heading (`loader`).
  const loadList = loader(() => import('./views/ListView.svelte'));
  const loadViews = loader(() => import('./views/ViewsView.svelte'));
  const loadSide = loader(() => import('./views/SideTasks.svelte'));
  const loadSidePlan = loader(() => import('./views/SidePlan.svelte'));
  const loadSideReview = loader(() => import('./views/SideReview.svelte'));
  const loadSideLists = loader(() => import('./views/SideLists.svelte'));
  const loadSideOffice = loader(() => import('./views/SideOffice.svelte'));
  const loadBoard = loader(() => import('./views/BoardView.svelte'));
  const loadInbox = loader(() => import('./views/InboxView.svelte'));
  // The card of a task and its float are drawn after the start, and are about 45 kB of it: loaded with the idle chunks.
  const loadDetail = loader(() => import('./views/Detail.svelte'));
  const loadTaskDialog = loader(() => import('./views/TaskDialog.svelte'));
  // What finishing a task asks: of the dialogs the one opened most, so it comes with the idle chunks too.
  const loadDone = loader(() => import('./views/DoneDialog.svelte'));
  // New task, with all its fields the largest dialog of the page: `keepTyped` keeps what is typed until it is there.
  const loadCapture = loader(() => import('./views/Capture.svelte'));
  const loadDocsDialog = loader(() => import('appkit-ui/DocsDialog.svelte'));
  let preloaded = false;
  $effect(() => {
    if (app.phase !== 'ready' || preloaded) return;
    preloaded = true;
    // The words of the views that load on demand too (i18n.ts `loadViewWords`): `Lazy` draws a view once they are there.
    preload([loadList, loadSide, loadViews, loadBoard, loadInbox, loadDetail, loadTaskDialog, loadCapture, loadDone, loadAttachBar, loadMarkdown, loader(() => loadViewWords(app.lang))]);
    // The fonts of the signs the page's font lacks, found while idle too: else the first view that shows one finds it
    // in its layout (lib/fallbackFonts.ts).
    resolveFallbackFonts(document);
  });
  let chordTimer: ReturnType<typeof setTimeout> | undefined;
  let searchBox: HTMLInputElement | null = null;
  // Who waits for the search box of the list (`focusSearch`): it is there only once the list is drawn.
  let searchBoxWanted: ((box: HTMLInputElement) => void)[] = [];
  function setSearchBox(box: HTMLInputElement | null): void {
    searchBox = box;
    if (!box) return;
    const waiting = searchBoxWanted;
    searchBoxWanted = [];
    for (const take of waiting) take(box);
  }
  // The hints of the views come from a part loaded after the start (menuGroupHints.ts).
  let groupHint = $state<(lang: string, group: string) => string>(() => '');

  onMount(() => {
    void app.start(code);
    void import('./lib/menuGroupHints').then((m) => (groupHint = m.groupHint));
    const onFocus = () => void app.focused();
    window.addEventListener('focus', onFocus);
    // A tab shown again wakes the poll of a followed run (a focus event does not come for a tab switch in every browser).
    const onVisible = () => {
      if (document.visibilityState === 'visible') app.tabShown();
    };
    document.addEventListener('visibilitychange', onVisible);
    // A reminder that comes due is told by a system notice: the clock looks twice a minute (a minute is the finest a
    // reminder has), and at once when the window is back (a PC that slept).
    // The same clock asks for the claims of other machines when it is time (lib/claimsFresh.svelte.ts).
    const noticeClock = setInterval(() => {
      app.tellDueReminders();
      void app.claimsFresh.beat();
    }, 30_000);
    // A middle click or Ctrl+click on a task opens it in a new tab, as a link does.
    const stopApart = installTaskApart(app, window);
    // Where somebody writes, for what puts text there from elsewhere (the timestamp of a recording).
    const stopWriting = watchWriting(document);
    return () => {
      stopWriting();
      stopApart();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(noticeClock);
      clearTimeout(chordTimer);
      app.stop();
    };
  });

  $effect(() => {
    document.documentElement.lang = app.lang;
    if (app.theme === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = app.theme;
    // How close the rows of the lists stand (`--row-pad-y` in app.css); normal is no attribute.
    if (app.density === 'normal') document.documentElement.removeAttribute('data-density');
    else document.documentElement.dataset.density = app.density;
  });

  // The tab says which vault it shows: two of them open side by side are told apart. The capture window owns its title
  // (the hide channel below), so the page title stays out of it.
  $effect(() => {
    if (captureWindow) return;
    document.title = pageTitle(app, t('app.title'));
  });

  // The quick-capture window: open the dialog as soon as the page is ready, and once the person has added a task or
  // cancelled it (the dialog closed), set the title the shell hides the window by. The shell reloads the window, so the
  // next time the hotkey brings it up the form is blank again. `captureWasOpen` is plain state on purpose: it must not
  // make the effect run again (no loop with `openCapture`).
  let captureWasOpen = false;
  $effect(() => {
    if (!captureWindow || app.phase !== 'ready') return;
    if (app.capturing) {
      captureWasOpen = true;
      return;
    }
    if (captureWasOpen) document.title = CAPTURE_HIDE_TITLE;
    else untrack(() => app.openCapture());
  });

  function typing(target: EventTarget | null): boolean {
    return (
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        // A ticked box is not typing: the keys of the page work on after a click on a mark, or on a row of the side bar.
        (target.tagName === 'INPUT' && !target.matches('.mark, [data-surface="side"] input[type="checkbox"]')) ||
        ['TEXTAREA', 'SELECT'].includes(target.tagName) ||
        // An open menu has its own keys; a letter there is not a shortcut of the
        // page. (The buttons of the bar are not it: after a choice the focus
        // sits there and j and k are still the list's.) A dialog is modal: what
        // is behind it is not reached by a key.
        target.closest('[role="menu"], dialog') !== null)
    );
  }

  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph']);

  function setChord(on: boolean): void {
    chord = on;
    clearTimeout(chordTimer);
    // A `g` that nothing follows is forgotten.
    if (on) chordTimer = setTimeout(() => (chord = false), keymap.chord.timeoutMs);
  }

  /** One task in place of the view: a window of its own (detached from a float), or a pinned tab. */
  const alone = $derived((app.solo || app.full) && app.selected !== null);
  /** The window of its own: without the rail's mark and the tabs. */
  const apartTask = $derived(app.solo && app.selected !== null);
  /** One document alone (a window of its own): until another view is chosen, or the page has to say something first. */
  const docAlone = $derived(app.docAlone && standsAlone(app.view) && (app.phase === 'ready' || app.phase === 'starting'));
  $effect(() => {
    if (app.docAlone && !standsAlone(app.view)) app.docAlone = false;
  });

  /**
   * The key `c` in the float of a task, on one of its buttons (not in a field): a new task, as from the page. The
   * capture opens over the float, and the task it makes is shown in the float after it, so that one task after the
   * other is captured with c, its title and Enter.
   */
  function captureFromFloat(event: KeyboardEvent): boolean {
    const target = event.target;
    if (event.key !== 'c' || event.repeat || !(target instanceof HTMLElement)) return false;
    if (!target.closest('dialog')?.classList.contains('peek')) return false;
    if (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return false;
    if (target.closest('[role="menu"]') !== null) return false;
    event.preventDefault();
    app.openCapture();
    return true;
  }

  /** New task was asked for and is still on its way: a letter goes to its title, Escape takes the wish back. */
  function keepTyped(event: KeyboardEvent): boolean {
    if (!app.capturing || loadCapture.loaded() !== undefined) return false;
    const title = typedAhead(app.captureTitle, event);
    if (title !== null) app.captureTitle = title;
    else if (event.key === 'Escape') app.closeCapture();
    else return false;
    event.preventDefault();
    return true;
  }

  function onKey(event: KeyboardEvent): void {
    if (keepTyped(event)) return;
    if (alone) scrollByKey(event, document.querySelector('.solo .detail-body'));
    // The palette is not a single-key shortcut: it opens with Ctrl or Cmd and K, also in a field and with the keys off;
    // not when the field took the key already (Ctrl+K puts a link into a Markdown text with its formatting row).
    if (app.phase === 'ready' && !event.defaultPrevented && matches(keymap.palette, pressOf(event))) {
      event.preventDefault();
      // Only opens: a second press while it is open leaves it as it is (Escape closes).
      app.openPalette();
      return;
    }
    // With the single keys off too: closing is no shortcut.
    if (!app.shortcuts && event.key === 'Escape' && app.taskDocked && !app.docFloats && !event.defaultPrevented && !typing(event.target)) app.closePeek();
    if (!app.shortcuts || app.phase !== 'ready') return;
    // A key an element of the page already took (the Escape that closed a popup) is not also a key of the page.
    if (event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!event.shiftKey && captureFromFloat(event)) return;
    if (typing(event.target)) return;
    if (MODIFIERS.has(event.key)) return;
    if (chord) {
      setChord(false);
      // Only a key that is part of the chord is taken; Tab and the others
      // keep doing what they do.
      const target = keymap.chord.targets[event.key];
      if (target !== undefined) {
        app.setView(target as View);
        event.preventDefault();
        return;
      }
      // `g 1` to `g 7`: the areas of the rail, by their place in it whether or not all are offered.
      const area = rail.find((r) => areaKeyOf(r.id) === event.key);
      if (area) {
        app.setView(area.view as View);
        event.preventDefault();
        return;
      }
    }
    // The detail of a window of one task stands in place of the view, and the float of a task over it: the keys of
    // the view do not reach what is hidden behind them (a focus that fell out of the float onto the page would move the
    // list under it, or write a field of the inbox).
    // A panel that lies over the view hides it too.
    const view = alone || app.taskFloatOpen || app.docFloats || shell.drawer !== null ? null : app.view;
    // The board: Shift with j, k, h or l writes (reorder inside the group, set the status). The letter's case is not
    // trusted: CapsLock turns a plain j into 'J'.
    if (view === 'board' && event.shiftKey && /^[jkhl]$/i.test(event.key)) {
      event.preventDefault();
      const id = app.selectedId;
      if (id !== null && !event.repeat) {
        const key = event.key.toLowerCase();
        if (key === 'j' || key === 'k') void app.stepCard(id, key === 'j' ? 1 : -1);
        else void app.shiftColumn(id, key === 'l' ? 1 : -1);
      }
      return;
    }
    // The inbox: a single key writes a field of the selected task. Holding a key does not write it again.
    if (view === 'inbox') {
      // The letter's case is not trusted here either: with CapsLock on, j and u arrive as J and U (without Shift).
      const letter = event.key.length === 1 && !event.shiftKey ? event.key.toLowerCase() : event.key;
      if (letter === 'j' || letter === 'k') {
        event.preventDefault();
        app.moveSelectionInbox(letter === 'j' ? 1 : -1);
        return;
      }
      if (letter === 'u') {
        event.preventDefault();
        if (!event.repeat) void app.undo();
        return;
      }
    }
    // The acceptance and the decisions: their own keys (see each view).
    if ((view === 'abnahme' || view === 'decisions') && app.viewKeys?.(event)) {
      event.preventDefault();
      return;
    }
    if (view === 'inbox' && event.key !== 'g' && event.key !== 'G') {
      if (triageKey(event.key, event.shiftKey)) {
        event.preventDefault();
        if (!event.repeat) void app.triage(event.key, event.shiftKey);
        return;
      }
    }
    switch (event.key) {
      case 'g':
        setChord(true);
        break;
      case 'c':
        event.preventDefault();
        app.openCapture();
        break;
      case 'j':
        if (view === 'list') app.moveSelection(1);
        else if (view === 'inbox') app.moveSelectionInbox(1);
        else if (view === 'board') app.moveSelectionInColumn(1);
        break;
      case 'k':
        if (view === 'list') app.moveSelection(-1);
        else if (view === 'inbox') app.moveSelectionInbox(-1);
        else if (view === 'board') app.moveSelectionInColumn(-1);
        break;
      // The board: h and l change the column (Shift with j, k, h, l writes, above).
      case 'h':
        if (view === 'board') app.moveSelectionAcross(-1);
        break;
      case 'l':
        if (view === 'board') app.moveSelectionAcross(1);
        break;
      case 'o':
        // These views have no detail of their own: the selected task opens beside them, or in the float. (The inbox keeps its own, for
        // its keys: each press sorts the task and shows the next one.)
        if ((view === 'list' || view === 'board' || view === 'views') && app.selectedId !== null && !event.repeat) {
          event.preventDefault();
          app.peek(app.selectedId);
        }
        break;
      case 'x':
        // Holding the key does not flip the mark back and forth.
        // In every view that marks (the list, the board, the plan, the inbox, a saved view): the selected task.
        if (view !== null && app.marking && app.selectedId !== null && !event.repeat) {
          const id = app.selectedId;
          if (app.draws(id)) app.toggleMark(id);
        }
        break;
      case 'e':
        if (view === 'list' && !event.repeat) {
          event.preventDefault();
          app.openMatrix();
        }
        break;
      case '/':
        if (view === 'list') {
          event.preventDefault();
          void focusSearch();
        }
        break;
      case 'Escape':
        // The float of a task or of a document closes itself (the dialog takes its Escape); the selection and the marks
        // behind it stay.
        if (app.taskFloatOpen || app.docFloats) break;
        // In the list the marks go first; elsewhere there are none to see. A window of one task lets go of it and shows
        // its view.
        if (app.marking && app.marks.length > 0) app.clearMarks();
        // A docked task is closed first, its row stays chosen, as with the float.
        else if (app.taskDocked) app.closePeek();
        else app.select(null);
        break;
    }
  }

  // The code of the hub names what is missing; a code this page does not
  // know gets the general words.
  const setupKey = $derived.by(() => {
    const code = app.problem ?? '';
    return hasKey(app.lang, `setup.${code}.title`) ? code : 'unknown';
  });

  /** The name of a view in its tab. */
  const viewLabel = (id: string): string => (id === 'views' ? t('menu.saved_views') : id === 'lookup' ? t('menu.lookup') : t(`nav.${id}` as Key));
  /** The name of the tab that stands for a view in the strip of its area: its family's (viewFamilies.ts), or its own. */
  const entryLabel = (id: string): string => {
    const family = familyOf(id);
    return family === null ? viewLabel(id) : t(`family.${family.id}`);
  };
  /**
   * The name of the view shown, in the heading and as the name of the content: an inner tab with its family ("Statistics:
   * Areas"), a page that is one with its family by that name alone.
   */
  const shownLabel = (id: string): string => {
    const family = familyOf(id);
    return family === null || family.onePage ? entryLabel(id) : t('family.heading', { family: entryLabel(id), view: viewLabel(id) });
  };
  /** The hint of a view's tab: what it shows (`entry`: what its family shows), and the keys that go there while the single keys are on. */
  const viewHint = (id: string, entry = false): string => {
    const family = entry ? familyOf(id) : null;
    const hint = (family && groupHint(app.lang, `family.${family.id}`)) || groupHint(app.lang, `nav.${id}`) || t((id === 'lookup' ? 'hint.item.menu.lookup' : `hint.item.nav.${id}`) as Key);
    const keys = viewKeys(id);
    return keys === null ? hint : `${hint} ${t('menu.view_key', { keys })}`;
  };
  /** The keys that go to a view (`g p`), or null: no key goes there, or the single keys are off. */
  const viewKeys = (id: string): string | null => (app.shortcuts ? chordOf(id) : null);
  /** The task the engine names as the next one to take: the one the tile of that name shows. */
  const nextTaskId = $derived(app.next?.task?.id ?? null);

  /** The list with the cursor in its search box. */
  async function findTask(): Promise<void> {
    app.setView('list');
    await focusSearch();
  }

  /**
   * The cursor in the search box of the list. The list loads on demand: shown before its chunk and the words of the
   * views came (a link to the list, a key before the page was idle), the box is there only once `Lazy` has drawn the
   * list, so this waits for the box itself. Left for another view meanwhile, the cursor stays where it is.
   */
  async function focusSearch(): Promise<void> {
    const box = searchBox ?? (await new Promise<HTMLInputElement>((take) => searchBoxWanted.push(take)));
    if (app.view === 'list') box.focus();
  }

  /** The id of the selected task on the clipboard, and a word about it. */
  async function copyId(): Promise<void> {
    const id = app.selectedId;
    if (id === null) return;
    const ok = await copyText(navigator.clipboard, id);
    app.tell(ok ? 'ok' : 'error', ok ? 'menu.id_copied' : 'menu.copy_id_failed');
  }

  // The views of the tab Learning plans that are offered now (learnViews.ts).
  const learnSections = $derived(learnMenu({ can: (c) => app.can(c), gamification: app.gamification }));
  // The views of the tab Office the engine serves now (officeViews.ts).
  const officeSections = $derived(officeMenu((c) => app.can(c)));
  // The inner tabs of the family the view shown belongs to: those the engine serves, as the menus have them. None for a
  // view that stands alone, for a family that is one page, with one tab left, and in a window of one card or one task.
  const familyShown = $derived.by(() => {
    const family = familyOf(app.view);
    if (family === null || family.onePage || app.statsCard !== null) return null;
    const tabs = family.views
      .filter((id) => offered.has(id))
      .map((id) => ({ id: id as View, label: viewLabel(id), hint: viewHint(id), ...apart(id as View) }));
    return tabs.length < 2 ? null : { label: t(`family.${family.id}`), tabs };
  });
  // The views of the tab Documents the engine serves now (docViews.ts): both or none.
  const docViews = $derived(docMenu((c) => app.can(c)));

  // ── the areas (lib/shellAreas.ts): the rail, and the tabs of the one shown ─────────────────────────────────────

  const shell = new ShellState('tasks.shell', window.localStorage);
  /** Every view that can be opened now: what the engine serves and this variant has. The reference (`lookup`) always. */
  const offered = $derived(
    new Set<string>([
      ...viewMenu(viewFacts((c) => app.can(c), app.hasHub, app.briefShown), VIEW_GROUPS).flatMap((e) =>
        (e.kind === 'view' ? [e] : e.kind === 'submenu' ? e.views : []).filter((v) => !v.disabled).map((v) => v.id),
      ),
      ...[...officeSections, ...learnSections].flatMap((s) => s.views),
      ...docViews,
      ...(app.canChecklists ? ['lists'] : []),
      'lookup',
    ]),
  );
  /** The view shown last in each area: the rail goes back to it. */
  let left = $state.raw<Partial<Record<AreaId, string>>>({});
  const area = $derived(areaOf(app.view));
  $effect(() => {
    const view = app.view;
    const at = area;
    if (at !== null) left = { ...untrack(() => left), [at]: view };
  });
  // Before the page is ready nothing can be opened: the rail is empty then.
  const rail = $derived(app.phase === 'ready' ? railOf(offered, left) : []);
  /** The whole address of a view: `/#view=...` alone reads as a jump inside the page (axe: a skip link without a target). */
  const placeOf = (view: string): string => new URL(apart(view as View).href, location.href).href;
  const railItems = $derived(
    rail.map(({ id, view }) => ({
      id,
      label: t(`shell.area.${id}`),
      icon: AREA_ICONS[id],
      href: placeOf(view),
      // A window of one task or one card shows no area: the rail leads out of it.
      current: area === id && !apartTask && app.statsCard === null,
      onselect: () => app.setView(view as View),
    })),
  );
  /** The keys of the page for the overview in the status bar: from the tables `onKey` goes by, for what is offered. */
  const pageKeys = $derived({
    view: alone ? null : app.view,
    name: alone ? t('peek.label') : shownLabel(app.view),
    goes: [
      ...Object.entries(keymap.chord.targets).flatMap(([key, view]) => (offered.has(view) ? [{ key, label: shownLabel(view) }] : [])),
      // The areas in one line: the overview stays above the bar in a low window.
      ...(rail.length === 0
        ? []
        : [
            {
              key: [rail[0]!, rail.at(-1)!].map((r) => areaKeyOf(r.id)).join('–'),
              label: t('footer.areas', { areas: rail.map(({ id }) => `${areaKeyOf(id)} ${t(`shell.area.${id}`)}`).join(', ') }),
            },
          ]),
    ],
    ondocs: () => void openDocs(null),
  });
  const tabOf = (view: string) => ({ label: entryLabel(view), hint: viewHint(view, true), href: placeOf(view) });
  /** The strip above the content; none in a window of one task or one card, which has nothing beside it. */
  const strip = $derived.by(() => {
    if (app.phase !== 'ready' || apartTask || app.statsCard !== null || area === null) return null;
    const { fixed, more } = tabsOf(area, offered, app.view);
    const thing = shownThing(app);
    const pins = app.pins.of(area);
    return {
      pins,
      offer: thing,
      label: t('shell.tabs_of', { area: t(`shell.area.${area}`) }),
      tabs: fixed.map(({ id, view }) => ({ id, view, ...tabOf(view) })),
      more: more.map(({ id, view }) => ({ id, view, ...tabOf(view) })),
      current:
        // A task is its tab while it fills the page, a plan and a document while their view shows them.
        // The id of an unpinned task stays the current one: the strip closes the tab first and asks then whether it was
        // the open one, to show its neighbour.
        thing !== null && (app.full || (pinnedThing(thing.id)?.kind !== 'task' && pins.has(thing.id)))
          ? thing.id
          : fixed.find(({ id }) => id === app.view || familyOf(id)?.views.includes(app.view))?.id ?? '',
    };
  });
  /** The shown thing has a tab in the strip: its name is the panel's. */
  const hasTab = $derived(strip !== null && [...strip.tabs, ...strip.pins.list].some((tab) => tab.id === strip.current));
  const uid = $props.id();
  const panel = `${uid}-view`;
  // The side bar: the sections of the area (lib/sideBar.ts), those with something to show. Drawn is what stands open.
  const SIDE_LABELS = {
    views: 'views.bar',
    filters: 'lists.none',
    areas: 'nav.areas',
    tags: 'views.sel.tags',
    plans: 'views.sel.plans',
    projects: 'views.sel.projects',
    warnings: 'shell.side.warnings',
    period: 'done.period',
    cut: 'shell.side.cut',
    month: 'shell.side.month',
    show: 'shell.side.show',
    people: 'shell.side.people',
    narrow: 'shell.side.narrow',
    lists: 'nav.lists',
  } as const satisfies Record<SideId, Key>;
  // What the plan warns about: of the chosen plan, or of every task (counted only beside the views of the plan).
  const planWarnings = $derived.by(() => {
    if (area !== 'plan') return 0;
    const plan = chosenPlan(app.snapshot?.plans ?? [], app.planChoice);
    const found = warningsOf(app.snapshot?.plan, app.tasks, plan === '' ? null : plan);
    return found.cycles.length + found.conflict_groups.length + found.warnings.length;
  });
  const areasChosen = $derived(
    app.view === 'done' ? (app.doneArea === undefined ? 0 : 1) : app.view === 'decisions' ? (app.decisionsArea === '' ? 0 : 1) : app.filter.areas.length,
  );
  /** What the head of a section counts: what is ticked in it, or what it warns of. */
  const countOf = (id: SideId): number =>
    id === 'areas' ? areasChosen : id === 'tags' ? (app.filter.fields.tag?.length ?? 0) : id === 'warnings' ? planWarnings : 0;
  /** Whether a section has something to show. */
  const sideHas = (id: SideId): boolean => {
    if (id === 'views') return app.can('views');
    if (id === 'tags') return countOf('tags') > 0 || app.tasks.some((task) => (task.tags?.length ?? 0) > 0);
    // Without a plan the way back from a project to every task is still there.
    if (id === 'plans') return (app.snapshot?.plans ?? []).length > 0 || app.projects.length > 0;
    if (id === 'projects') return app.projects.length > 0;
    if (id === 'warnings') return planWarnings > 0;
    if (id === 'month') return app.view === 'calendar' || app.view === 'taskcalendar' || (app.view === 'worktime' && app.canTimeStats);
    if (id === 'show') return app.view === 'calendar' && (app.canMeetings || app.canStudyTime || (app.canTimeEntries && timeLayer(app).on));
    if (id === 'people') return app.view === 'calendar' && app.canMeetings;
    if (id === 'narrow') return (app.view === 'meetings' && app.canMeetings) || (app.view === 'contacts' && app.canContacts);
    if (id === 'lists') return app.canChecklists;
    if (area !== 'review') return true;
    // By the view: the machines and the short report have none of these.
    const cards = cardsOf(app.view);
    if (id === 'cut') return cards.includes('chart') || cards.includes('history');
    if (id === 'period') return app.view === 'done' || app.view === 'decisions' || (cards.includes('history') && app.can('history'));
    return cards.length > 0 || app.view === 'done' || app.view === 'decisions' || app.view === 'abnahme';
  };
  const side = $derived.by(() => {
    if (app.phase !== 'ready' || alone || area === null || app.statsCard !== null) return null;
    const entries = sideOf(area, sideHas);
    if (entries.length === 0) return null;
    const contents: Record<SideId, Snippet> = {
      views: sideViews,
      filters: sideFilters,
      areas: sideAreas,
      tags: sideTags,
      plans: sidePlans,
      projects: sideProjects,
      warnings: sideWarnings,
      period: sidePeriod,
      cut: sideCut,
      month: sideMonth,
      show: sideShow,
      people: sidePeople,
      narrow: sideNarrow,
      lists: sideLists,
    };
    return {
      label: t('shell.in_area', { area: t(`shell.area.${area}`) }),
      sections: entries.map(({ id, folded }) => {
        // A folded section says how much of it is on.
        const count = countOf(id);
        return { id, label: t(SIDE_LABELS[id]), ...(count > 0 ? { count } : {}), ...(folded ? { open: false } : {}), content: contents[id] };
      }),
    };
  });
  const sideDrawn = (id: SideId): boolean => {
    const section = side?.sections.find((s) => s.id === id);
    return section !== undefined && shell.isOpen('side') && shell.sectionOpen(section);
  };
  // The name of the content (the landmark `main`), and what the shell remembers its panels under.
  // An open task stands docked at its right, unless the float was chosen for it.
  $effect(() =>
    shell.show({
      id: alone ? 'task' : app.view,
      label: alone ? t('peek.label') : shownLabel(app.view),
      ...(side ? { side } : {}),
      ...(app.taskDocked ? { aside: { label: t('detail.label'), head: taskHead, content: taskDetail } } : {}),
      start: { side: startOf(app.view).side, aside: app.taskDocked },
    }),
  );
  // Opened (again): its panel is shown, also where it lies over the content.
  $effect(() => {
    void app.peeks;
    if (app.taskDocked) untrack(() => shell.set('aside', true));
  });
  // Shut by its button, Escape or a click beside it: the task is closed. A window that became smaller shuts the panel by
  // itself: the task that was read is shown on, over the content now.
  let panelWas = { open: false, width: '', view: '' };
  $effect(() => {
    const now = { open: shell.isOpen('aside'), width: shell.width, view: app.view };
    if (panelWas.open && !now.open && app.taskDocked) {
      if (panelWas.width !== now.width) untrack(() => shell.set('aside', true));
      else if (panelWas.view === now.view) app.closePeek();
    }
    panelWas = now;
  });
  // The focus that was in the panel goes to the content when the task is closed, and into the panel when it was docked.
  let wasDocked = false;
  $effect(() => {
    const docked = app.taskDocked;
    if (docked === wasDocked) return;
    wasDocked = docked;
    const floats = app.taskFloatOpen;
    void tick().then(() => {
      if (document.activeElement !== null && document.activeElement !== document.body) return;
      if (!docked && !floats) mainArea?.closest('main')?.focus({ preventScroll: true });
    });
  });
  // A right click on an empty place of the content is one on the view, so the target is the whole landmark.
  $effect(() => {
    const main = mainArea?.closest('main');
    if (!main) return;
    const target = contextTarget(main, viewTarget(app.view));
    return () => target.destroy();
  });
  // The menu bar of the page (the native shell shows the same entries): actions only, the views are in the rail and the tabs.
  const menus = $derived.by((): Menu[] => {
    const more = moreSections(app);
    const ready = app.phase === 'ready';
    return [
      {
        id: 'tasks',
        label: t('menu.tasks'),
        hint: t('hint.ui.menu.tasks'),
        items: [
          { kind: 'section', label: t('menu.sec.create') },
          {
            kind: 'action',
            label: t('menu.capture'),
            hint: t('hint.item.menu.capture'),
            shortcut: app.shortcuts ? 'C' : undefined,
            disabled: !ready,
            onselect: () => app.openCapture(),
          },
          {
            kind: 'action',
            label: t('menu.intent'),
            hint: t('hint.item.menu.intent'),
            disabled: !ready,
            onselect: () => app.openIntent(),
          },
          ...(app.canMeetings
            ? [
                {
                  kind: 'action' as const,
                  label: t('menu.meeting'),
                  hint: t('hint.item.menu.meeting'),
                  disabled: !ready || !app.canMakeMeetings,
                  onselect: () => app.openMeetingForm(),
                },
              ]
            : []),
          ...(app.canContacts
            ? [
                {
                  kind: 'action' as const,
                  label: t('menu.contact'),
                  hint: groupHint(app.lang, 'menu.contact'),
                  disabled: !ready || !app.canMakeContacts,
                  onselect: () => app.openContactForm(),
                },
              ]
            : []),
          ...(app.canChecklists
            ? [
                {
                  kind: 'action' as const,
                  label: t('menu.list_new'),
                  hint: t('hint.item.menu.list_new'),
                  disabled: !ready || app.readOnly,
                  onselect: () => app.askNewChecklist(),
                },
              ]
            : []),
          { kind: 'section', label: t('menu.sec.find') },
          {
            kind: 'action',
            label: t('menu.find_task'),
            hint: t('hint.item.menu.find_task'),
            shortcut: app.shortcuts ? '/' : undefined,
            disabled: !ready,
            onselect: () => void findTask(),
          },
          {
            kind: 'action',
            label: t('menu.palette'),
            hint: t('hint.item.menu.palette'),
            shortcut: 'Ctrl+K',
            disabled: !ready,
            onselect: () => app.openPalette(),
          },
          {
            kind: 'action',
            label: t('menu.next_task'),
            hint: t('hint.item.menu.next_task'),
            disabled: !ready || nextTaskId === null,
            onselect: () => nextTaskId !== null && app.reveal(nextTaskId),
          },
          { kind: 'section', label: t('menu.sec.edit') },
          {
            kind: 'action',
            label: t('menu.copy_id'),
            hint: t('hint.item.menu.copy_id'),
            disabled: !ready || app.selectedId === null,
            onselect: () => void copyId(),
          },
          {
            kind: 'action',
            label: t('menu.reset_filter'),
            hint: t('hint.item.menu.reset_filter'),
            disabled: !ready,
            onselect: () => app.resetFilter(),
          },
        ],
      },
      {
        id: 'project',
        label: t('menu.project'),
        hint: t('hint.ui.menu.project'),
        onopen: () => vaultMenuOpened(app),
        items: [
          ...vaultMenuItems(app),
          {
            kind: 'action',
            label: t('menu.rescan'),
            hint: t('hint.item.menu.rescan'),
            disabled: !ready,
            onselect: () => void app.focused(),
          },
          { kind: 'section', label: t('menu.sec.plan') },
          {
            kind: 'action',
            label: t('plan.new.button'),
            hint: t('hint.item.plan.new.button'),
            disabled: app.phase !== 'ready' || !app.can('plan_new'),
            onselect: () => app.openPlanWizard(),
          },
          { kind: 'section', label: t('menu.sec.page') },
          { kind: 'action', label: t('menu.reload'), hint: t('hint.item.menu.reload'), onselect: () => window.location.reload() },
        ],
      },
      {
        id: 'options',
        label: t('menu.options'),
        hint: t('hint.ui.menu.options'),
        items: [
          // The kinds of options: each opens the options on its tab (OptionsDialog.svelte); what only some pages have
          // (the engine's variables, the accounts of the hub, the types of time) stands apart.
          ...OPTION_SECTIONS.map((id) => ({
            kind: 'action' as const,
            label: t(`menu.opt.${id}` as Key),
            hint: t(`hint.item.menu.opt.${id}` as Key),
            onselect: () => app.options.open(id),
          })),
          ...(more.length === 0 ? [] : [{ kind: 'section' as const, label: t('menu.sec.more_settings') }]),
          ...more.map((id) => ({
            kind: 'action' as const,
            label: t(`menu.${id}` as Key),
            hint: t(`hint.item.menu.${id}` as Key),
            onselect: () => app.options.open(id),
          })),
          ...(fromDisk
            ? [
                { kind: 'section' as const, label: t('menu.sec.shortcut') },
                {
                  kind: 'action' as const,
                  label: t('menu.shortcut'),
                  hint: t('hint.item.menu.shortcut'),
                  onselect: () => (shortcutOpen = true),
                },
                {
                  kind: 'action' as const,
                  label: t('menu.update'),
                  hint: t('hint.item.menu.update'),
                  onselect: () => (updateOpen = true),
                },
              ]
            : []),
        ],
      },
      {
        id: 'help',
        label: t('menu.help'),
        hint: t('hint.ui.menu.help'),
        items: [
          {
            kind: 'action',
            label: t('menu.about'),
            hint: t('hint.item.menu.about'),
            disabled: !app.canAbout,
            onselect: () => app.openAbout('info'),
          },
          {
            kind: 'action',
            label: t('menu.versions'),
            hint: t('hint.item.menu.versions'),
            disabled: !app.canAbout,
            onselect: () => (app.versionsOpen = true),
          },
          {
            kind: 'action',
            label: t('menu.report'),
            hint: t('hint.item.menu.report'),
            disabled: !app.canAbout,
            onselect: () => app.openAbout('report'),
          },
          {
            kind: 'action',
            label: t('menu.messages'),
            hint: t('hint.item.menu.messages'),
            onselect: () => app.openMessages(),
          },
          ...(app.setupState.installStep
            ? [
                {
                  kind: 'action' as const,
                  label: t('menu.install'),
                  hint: t('hint.item.menu.install'),
                  onselect: () => (installOpen = true),
                },
              ]
            : []),
          ...helpItems({
            text: (key, params) => t(key, params),
            docs: DOC_LIST,
            opendoc: (id) => void openDocs(id),
            opensearch: () => void openDocs(null),
            repo: { url: REPO_URL },
            license: LICENSE,
          }),
        ],
      },
    ];
  });
  const contextRegistry = $derived(createContextRegistry(app));
  // The marked tasks of the view that is shown (the list, the board, the plan, the inbox, a saved view); read when the
  // menu opens.
  const markedTargets = () => {
    const here = new Set(app.marksHere);
    return app.tasks.filter((x) => here.has(x.id)).map(taskTarget);
  };
  // What the view draws now (`App.drawn`): read from the main area whenever a task comes or goes there, once a frame.
  let mainArea: HTMLElement | undefined = $state();
  $effect(() => {
    const root = mainArea;
    if (!root) return;
    let frame = 0;
    const read = (): void => {
      frame = 0;
      app.drawn = new Set(shownMarkIds(root.ownerDocument));
    };
    const observer = new MutationObserver(() => {
      if (frame === 0) frame = requestAnimationFrame(read);
    });
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-mark-id'] });
    read();
    return () => {
      observer.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
      app.drawn = null;
    };
  });
  // The context menu is built at once (the browser's menu is replaced or not before the event is over), so the fields
  // of the engine for "open as a view" are read when the page is ready, not at the first right click.
  $effect(() => {
    if (app.phase === 'ready' && app.can('groupings')) void app.viewsState.loadGroupings();
  });
  // The documentation window: opened at a document from the Help menu, or at its search box.
  let docsOpen = $state(false);
  let docsAt = $state<string | null>(null);
  // Unsaved fields (the option to save them with a button): the browser asks before the page is closed or reloaded, and
  // only while there are some, so a page without them leaves without a question.
  $effect(() => {
    // Also what was typed into an entry of a checklist and is not saved yet (a pause not over, a write on its way), and
    // the chapters of a recording.
    if (app.hasDrafts || app.hasChecklistUnsaved || app.hasChapterDrafts) return warnBeforeUnload();
  });
  let docTexts = $state.raw<readonly DocEntry[]>([]);
  // The window of the kit reads the documents with its Markdown reader: it comes with the documents, when Help is first
  // opened, so that the reader is not in the start of the page (tools/check-bundle-size.py).
  let DocsDialog = $state.raw<(typeof import('appkit-ui/DocsDialog.svelte'))['default'] | null>(null);
  async function openDocs(id: string | null): Promise<void> {
    try {
      const [texts, dialog] = await Promise.all([loadDocs(), loadDocsDialog()]);
      docTexts = texts;
      DocsDialog = dialog.default;
    } catch {
      app.toast = { kind: 'error', text: t('docs.failed') };
      return;
    }
    docsAt = id;
    docsOpen = true;
  }
</script>

<svelte:window onkeydown={onKey} />

{#snippet bar()}
  <div class="bar">
    <!-- The mark alone: beside the menu Tasks the word stood twice. The name and the version are in the hint. -->
    <Brand label={t('app.title')} hint={t('hint.ui.brand', { name: t('app.title'), version: app.appVersion })} onclick={() => app.setView('today')}>
      <span class="brand-mark" translate="no"><img src={logo} alt="" width="24" height="24" /></span>
    </Brand>
    <MenuBar {menus} label={t('menu.label')} labels={{ submenuCurrent: t('menu.current') }} />
    <span class="spacer"></span>
    {#if app.conflicts.length > 0}
      <ConflictsButton {app} />
    {/if}
    {#if app.phase === 'ready' && app.barAreas}
      <!-- A trial: the areas of the filter, for whatever view is shown (the same filter the list has). -->
      <AreaFilter {app} hint={t('hint.ui.bar.areas')} />
    {/if}
    {#if app.phase === 'ready' && app.mode !== 'web'}
      <!-- In every view: the bar is the same in all of them. The hub ends the session and its streams; the page then
           shows the pairing state. -->
      <SignOutButton label={t('session.sign_out')} hint={t('hint.ui.session.sign_out')} onsignout={() => app.signOut()} />
    {/if}
  </div>
{/snippet}

{#snippet tabs()}
  {#if strip}<AreaTabs {app} {...strip} {panel} lateHint={(group) => groupHint(app.lang, group)} />{/if}
{/snippet}

{#snippet status()}
  {#if app.phase === 'ready'}<PageStatus {app} keys={pageKeys} />{/if}
{/snippet}

{#snippet taskHead()}<div class="task-head"><TaskHead {app} docked onreveal={() => void tick().then(() => document.querySelector<HTMLElement>('[data-shell-close="aside"]')?.focus())} /></div>{/snippet}
{#snippet taskDetail()}<Lazy {app} load={loadDetail} words={false} extra={{ docked: true }} />{/snippet}
{#snippet sidePart(id: SideId)}{#if sideDrawn(id)}<Lazy {app} load={area === 'plan' ? loadSidePlan : area === 'review' ? loadSideReview : area === 'office' ? loadSideOffice : area === 'lists' ? loadSideLists : loadSide} extra={{ section: id, onopened: () => shell.drawer === 'side' && shell.set('side', false) }} />{/if}{/snippet}
{#snippet sideViews()}{@render sidePart('views')}{/snippet}
{#snippet sideFilters()}{@render sidePart('filters')}{/snippet}
{#snippet sideAreas()}{@render sidePart('areas')}{/snippet}
{#snippet sideTags()}{@render sidePart('tags')}{/snippet}
{#snippet sidePlans()}{@render sidePart('plans')}{/snippet}
{#snippet sideProjects()}{@render sidePart('projects')}{/snippet}
{#snippet sideWarnings()}{@render sidePart('warnings')}{/snippet}
{#snippet sidePeriod()}{@render sidePart('period')}{/snippet}
{#snippet sideCut()}{@render sidePart('cut')}{/snippet}
{#snippet sideMonth()}{@render sidePart('month')}{/snippet}
{#snippet sideShow()}{@render sidePart('show')}{/snippet}
{#snippet sidePeople()}{@render sidePart('people')}{/snippet}
{#snippet sideNarrow()}{@render sidePart('narrow')}{/snippet}
{#snippet sideLists()}{@render sidePart('lists')}{/snippet}
{#snippet page()}
  <div class="view" id={panel} role={strip && !docAlone ? 'tabpanel' : undefined} aria-labelledby={strip && hasTab && !docAlone ? tabId(panel, strip.current) : undefined} aria-label={strip && !hasTab && !docAlone ? t('peek.label') : undefined} bind:this={mainArea}>
    <!-- The data is somebody else's text: one task that breaks a view must
         not take the whole page with it. -->
    <svelte:boundary>
      {#if app.phase === 'ready' && app.machine !== ''}
        <Lazy {app} words={false} load={() => import('./views/MachineNotice.svelte')} />
      {/if}
      {#if app.phase === 'starting'}
        <!-- The first list of a large vault can take long (its first scan): said, not a bare "Loading". -->
        <p class="note" role="status">{t(app.readingVault ? 'state.reading_vault' : 'state.loading')}</p>
      {:else if app.phase === 'needs_pairing'}
        <section class="card centered">
          <h1>{t('state.needs_pairing.title')}</h1>
          {#if app.pairLimited}
            <p role="alert">{t('state.needs_pairing.limited')}</p>
          {:else if app.pairRefused}
            <p role="alert">{t('state.needs_pairing.refused')}</p>
          {/if}
          <p>{t('state.needs_pairing.body')}</p>
          <pre translate="no"><code translate="no">tasks-desktop open</code></pre>
        </section>
      {:else if app.phase === 'offline'}
        <section class="card centered">
          <h1>{t('state.offline.title')}</h1>
          <p>{t('state.offline.body')}</p>
          <pre translate="no"><code translate="no">tasks-desktop serve</code></pre>
        </section>
      {:else if app.phase === 'unavailable'}
        <section class="card centered">
          <h1>{t(`setup.${setupKey}.title` as Key)}</h1>
          <p>{t(`setup.${setupKey}.body` as Key)}</p>
          <p class="muted">{t('state.unavailable.body')} <code translate="no">{app.problem ?? '?'}</code></p>
          <Lazy {app} words={false} when={app.problem === MARKER_PROBLEM} load={() => import('./views/MarkerRefused.svelte')} />
          <Lazy {app} words={false} load={() => import('./views/SetupCard.svelte')} />
        </section>
      {:else}
        <!-- Over the view stands only what the person has to act on; states that last are in the status bar (PageStatus). -->
        <HubNotice {app} />
        <Lazy {app} when={app.hasChapterDrafts} load={() => import('./views/ChapterDraftsLeft.svelte')} />
        {#if !__WEB_PAGE__}
          {#await import('./views/PhoneViewNotice.svelte') then { default: PhoneViewNotice }}<PhoneViewNotice {app} />{:catch}<!-- not loaded: said next time -->{/await}
        {/if}
        {#if app.can('milestones')}
          <!-- comes after the start, as a chunk of its own; without it the page is whole -->
          {#await import('./views/MilestoneReached.svelte') then { default: MilestoneReached }}<MilestoneReached {app} />{:catch}<!-- not loaded: no congratulation -->{/await}
        {/if}
        {#if (app.snapshot?.incomplete.length ?? 0) > 0}
          <div class="banner">
            <span role="alert">{t('data.incomplete')}</span>
            <button type="button" onclick={() => app.focused()}>{t('menu.rescan')}</button>
          </div>
        {/if}
        <h1 class="sr-only">
          <!-- Every view is named as its tab, an inner tab with its family. -->
          {alone ? t('peek.label') : shownLabel(app.view)}
        </h1>
        {#if !alone && familyShown}
          <FamilyTabs label={familyShown.label} tabs={familyShown.tabs} current={app.view} onselect={(view) => app.setView(view)} />
        {/if}
        {#if alone}
          <!-- A window of one task (detached from a float) or a pinned one: its detail, alone, as wide as the window allows. -->
          <div class="solo"><Lazy {app} load={loadDetail} words={false} /></div>
        {:else if app.view === 'today'}
          <Today {app} />
        {:else if app.view === 'plan'}
          <Lazy {app} load={() => import('./views/PlanView.svelte')} />
        {:else if app.view === 'board'}
          <!-- The board is the built-in view of the views; an engine that keeps no views shows it alone. -->
          {#if app.can('views')}<Lazy {app} load={loadViews} extra={{ board: true }} />{:else}<Lazy {app} load={loadBoard} />{/if}
        {:else if app.view === 'inbox'}
          <Lazy {app} load={loadInbox} />
        {:else if app.view === 'abnahme'}
          <Lazy {app} load={() => import('./views/AbnahmeView.svelte')} />
        {:else if !__WEB_PAGE__ && app.view === 'decisions'}
          <Lazy {app} load={() => import('./views/DecisionsView.svelte')} />
        {:else if app.view === 'workorder'}
          <Lazy {app} load={() => import('./views/WorkOrderView.svelte')} />
        {:else if app.view === 'cross'}
          <Lazy {app} load={() => import('./views/CrossView.svelte')} />
        {:else if app.view === 'tree'}
          <Lazy {app} load={() => import('./views/ProjectTree.svelte')} />
        {:else if app.view === 'meetings'}
          <Lazy {app} load={() => import('./views/MeetingsView.svelte')} />
        {:else if app.view === 'contacts'}
          <Lazy {app} load={() => import('./views/ContactsView.svelte')} />
        {:else if app.view === 'reports' || app.view === 'references'}
          <Lazy {app} load={() => import('./views/ReportsView.svelte')} extra={{ view: app.view }} />
        {:else if app.view === 'lists'}
          <Lazy {app} load={() => import('./views/ListsView.svelte')} />
        {:else if app.view === 'calendar'}
          <Lazy {app} load={() => import('./views/CalendarView.svelte')} />
        {:else if app.view === 'taskcalendar'}
          <Lazy {app} load={() => import('./views/TaskCalendarView.svelte')} />
        {:else if app.view === 'timeline'}
          <Lazy {app} load={() => import('./views/TimelineView.svelte')} />
        {:else if app.view === 'worktime'}
          <Lazy {app} load={() => import('./views/WorktimeView.svelte')} />
        {:else if app.view === 'reminders'}
          <Lazy {app} load={() => import('./views/RemindersView.svelte')} />
        {:else if isStatsView(app.view)}
          <!-- The views of the statistics are one view with fewer cards (statsViews.ts): one part, loaded once. -->
          <Lazy {app} load={() => import('./views/StatsView.svelte')} />
        {:else if app.view === 'done'}
          <Lazy {app} load={() => import('./views/FinishedView.svelte')} />
        {:else if app.view === 'views'}
          <Lazy {app} load={loadViews} />
        {:else if app.view === 'repos'}
          <Lazy {app} load={() => import('./views/ReposView.svelte')} />
        {:else if import.meta.env.MODE !== 'web' && app.view === 'brief'}
          <Lazy {app} load={() => import('./views/BriefView.svelte')} />
        {:else if app.view === 'machines'}
          <Lazy {app} load={() => import('./views/MachinesView.svelte')} />
        {:else if !__WEB_PAGE__ && app.view === 'repostatus'}
          <Lazy {app} load={() => import('./views/RepoStatusView.svelte')} />
        {:else if app.view === 'paths'}
          <Lazy {app} load={() => import('./views/PathsView.svelte')} />
        {:else if app.view === 'pathmap'}
          <Lazy {app} load={() => import('./views/PathMapView.svelte')} />
        {:else if app.view === 'competences'}
          <Lazy {app} load={() => import('./views/CompetencesView.svelte')} />
        {:else if app.view === 'badges' || app.view === 'rewards'}
          <!-- One page: the address of the rewards goes to their section. -->
          <Lazy {app} load={() => import('./views/BadgesPage.svelte')} />
        {:else if app.view === 'evidence'}
          <Lazy {app} load={() => import('./views/EvidenceView.svelte')} />
        {:else if app.view === 'learn'}
          <Lazy {app} load={() => import('./views/LearnView.svelte')} />
        {:else if app.view === 'learnnext'}
          <Lazy {app} load={() => import('./views/LearnNextView.svelte')} />
        {:else if app.view === 'learncards'}
          <Lazy {app} load={() => import('./views/LearnCardsView.svelte')} />
        {:else if app.view === 'learnstats'}
          <Lazy {app} load={() => import('./views/LearnStatsView.svelte')} />
        {:else if app.view === 'learntime'}
          <Lazy {app} load={() => import('./views/LearnTimeView.svelte')} />
        {:else if app.view === 'learnnotes'}
          <Lazy {app} load={() => import('./views/LearnNotesView.svelte')} />
        {:else if app.view === 'lookup'}
          <Lazy {app} load={() => import('./views/LookupView.svelte')} />
        {:else}
          <Lazy {app} load={loadList} extra={{ onsearchbox: setSearchBox }} />
        {/if}
      {/if}

      {#snippet failed(_error, reset)}
        <section class="card centered" role="alert">
          <h1>{t('error.title')}</h1>
          <p>{t('error.body')}</p>
          <button
            type="button"
            onclick={() => {
              reset();
              window.location.reload();
            }}>{t('error.reload')}</button
          >
        </section>
      {/snippet}
    </svelte:boundary>
    <!-- The context menu belongs to the content it was opened on: inside the main landmark. -->
    <!-- The marked rows of the list are the selection: a right click on one of them works on all of them. -->
    {#if app.phase === 'ready'}<ContextMenu registry={contextRegistry} label={t('ctx.label')} selection={markedTargets} />{/if}
  </div>
{/snippet}
{#if captureWindow}
  <!-- The shell's quick-capture window: nothing but the capture dialog (drawn below). No shell chrome, no rail, no view. -->
{:else if docAlone}
  <!-- One document, in a window of its own: no menu, no rail, no list. -->
  <main class="doc-alone" data-doc-alone>{@render page()}</main>
{:else}
  <Shell {shell} {t} rail={railItems} {bar} {tabs} {status}>{@render page()}</Shell>
{/if}
{#if app.phase === 'ready'}
  <Lazy {app} when={app.capturing} load={loadCapture} words={false} onfailed={() => app.closeCapture()} />
  <Lazy {app} when={app.planning} load={() => import('./views/PlanWizard.svelte')} onfailed={() => app.closePlanWizard()} />
  <Lazy {app} when={app.meetingDraft !== null} load={() => import('./views/MeetingForm.svelte')} onfailed={() => app.closeMeetingForm()} />
  <Lazy {app} when={app.meetingOpen !== null} load={() => import('./views/MeetingPage.svelte')} onfailed={() => app.closeMeeting()} />
  <Lazy {app} when={app.contactDraft !== null} load={() => import('./views/ContactForm.svelte')} onfailed={() => app.closeContactForm()} />
  <Lazy {app} when={app.contactsIo !== null} load={() => import('./views/ContactsIoDialog.svelte')} onfailed={() => app.closeContactsIo()} />
  <Lazy {app} when={app.timeDraft !== null} load={() => import('./views/TimeEntryDialog.svelte')} onfailed={() => app.closeTimeEntry()} />
  <Lazy {app} when={app.timeImportOpen} load={() => import('./views/TimeImportDialog.svelte')} onfailed={() => app.closeTimeImport()} />
  <Lazy {app} when={app.pathDraftOpen} load={() => import('./views/PathDraftDialog.svelte')} onfailed={() => app.closePathDraft()} />
  <Lazy {app} when={app.timeFetch !== null} load={() => import('./views/TimeFetchDialog.svelte')} onfailed={() => app.closeTimeFetch()} />
  <Lazy {app} when={app.contactOpen !== null} load={() => import('./views/ContactPage.svelte')} onfailed={() => app.closeContact()} />
  <Lazy {app} when={app.finishing !== null} load={loadDone} words={false} onfailed={() => app.cancelFinish()} />
  <Lazy {app} when={app.repriority !== null} load={() => import('./views/PrioDialog.svelte')} words={false} onfailed={() => app.cancelRepriority()} />
  <Lazy {app} when={app.matrix !== null} load={() => import('./views/Matrix.svelte')} onfailed={() => app.closeMatrix()} />
  <Lazy {app} when={app.taskPlace === 'float' && app.peeking && app.selectedId !== null} load={loadTaskDialog} words={false} onfailed={() => app.closePeek()} />
  <Lazy {app} when={app.finishedPeek !== null} load={() => import('./views/FinishedDialog.svelte')} words={false} onfailed={() => (app.finishedPeek = null)} />
  <Lazy {app} when={app.checking} load={() => import('./views/CheckDialog.svelte')} onfailed={() => app.closeChecks()} />
  <Lazy {app} when={app.blocking !== null} load={() => import('./views/BlockDialog.svelte')} words={false} onfailed={() => app.cancelBlock()} />
  <Lazy {app} when={app.dropMove !== null || app.dropChoose !== null} load={() => import('./views/DropMoveDialog.svelte')} words={false} onfailed={() => (app.cancelDropMove(), app.cancelDropChoose())} />
  <Lazy {app} when={app.exportAsk !== null} load={() => import('./views/ExportAskDialog.svelte')} onfailed={() => app.takeExportAsk()} />
  <Palette {app} />
  {#if DocsDialog}<DocsDialog
    float={floating}
    floatParams={{ kind: 'docs', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
    open={docsOpen}
    docs={docTexts}
    docId={docsAt}
    onclose={() => (docsOpen = false)}
    labels={{
      title: t('kit.docs.title'),
      label: t('kit.docs.label'),
      placeholder: t('kit.docs.placeholder'),
      none: t('kit.docs.none'),
      list: t('kit.docs.list'),
      close: t('kit.dismiss'),
    }}
  />{/if}
  <Lazy {app} when={app.conflictsOpen} load={() => import('./views/ConflictCenter.svelte')} onfailed={() => app.closeConflicts()} />
  <!-- The vaults of a hub: the page opened from disk has no entry for them (it chooses folders), and its one file does not carry them. -->
  {#if !__WEB_PAGE__}
    <Lazy {app} when={app.managingVaults} load={() => import('./views/VaultsDialog.svelte')} onfailed={() => app.closeVaults()} />
  {/if}
  <!-- They ask the ai-desktop of the hub's machine: the page opened from disk has none. -->
  {#if !__WEB_PAGE__}
    <Lazy {app} when={app.agentFor !== null} load={() => import('./views/AgentDialog.svelte')} onfailed={() => app.closeAgent()} />
    <Lazy {app} when={app.splitFor !== null} load={() => import('./views/SplitDialog.svelte')} onfailed={() => app.closeSplit()} />
  {/if}
  <Lazy {app} when={app.answer !== null} load={() => import('./views/AnswerDialog.svelte')} onfailed={() => app.closeAnswer()} />
  <Lazy {app} when={app.tagging !== null} load={() => import('./views/TagDialog.svelte')} onfailed={() => app.closeTagging()} />
{/if}
<!-- Outside the ready block: the Info dialog and its report are there when the engine is not (app.canAbout). -->
<Lazy {app} when={app.about.state !== 'closed'} load={() => import('./views/AboutDialog.svelte')} onfailed={() => app.closeAbout()} />
<Lazy {app} when={app.versionsOpen} load={() => import('./views/VersionsDialog.svelte')} onfailed={() => (app.versionsOpen = false)} />
<Lazy {app} when={app.messagesOpen} load={() => import('./views/MessagesDialog.svelte')} onfailed={() => app.closeMessages()} />
<!-- What only a hub fills (the installation, the reading places, the calendar address, the mail account) is not in the one file of the web page. -->
<!-- A chunk that did not come takes the dialog's state back: the entry of the menu then loads it again. -->
<Lazy
  {app}
  when={fromDisk && shortcutOpen}
  load={() => import('./views/ShortcutDialog.svelte')}
  extra={{ open: shortcutOpen, onclose: () => (shortcutOpen = false) }}
  onfailed={() => (shortcutOpen = false)}
/>
{#if !__WEB_PAGE__}
  <Lazy
    {app}
    when={installOpen}
    load={() => import('./views/InstallDialog.svelte')}
    extra={{ open: installOpen, onclose: () => (installOpen = false) }}
    onfailed={() => (installOpen = false)}
  />
{/if}
<Lazy
  {app}
  when={app.intentOpen}
  load={() => import('./views/IntentDialog.svelte')}
  extra={{ open: app.intentOpen, onclose: () => app.closeIntent() }}
  onfailed={() => app.closeIntent()}
/>
<Lazy
  {app}
  when={app.options.section !== null}
  load={() => import('./views/OptionsDialog.svelte')}
  onfailed={() => (app.options.section = null)}
/>
<Lazy
  {app}
  when={fromDisk && updateOpen}
  load={() => import('./views/UpdateDialog.svelte')}
  extra={{ open: updateOpen, onclose: () => (updateOpen = false) }}
  onfailed={() => (updateOpen = false)}
/>
<!-- While the float of a task or of a document or the dialog Vaults is open the toast is drawn inside it: they are modal, and the toast out
     here could not be reached nor be read out. -->
{#if !app.taskFloatOpen && !app.managingVaults && !app.docFloats}<Toast {app} side={app.taskDocked ? 'left' : 'right'} />{/if}

<style>
  .brand-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem 1rem;
    flex-wrap: wrap;
  }
  .spacer {
    flex: 1;
  }
  .doc-alone {
    position: relative;
    block-size: 100dvh;
    overflow: auto;
    padding: 1rem 1rem 0;
  }
  /* Positioned, so what is absolute in a view without a box of its own (the hidden labels, .sr-only) scrolls and is
     clipped with it: else it hangs on the page, and a long view (the finished tasks) makes the window scroll too. */
  :global(.kit-shell-main) {
    position: relative;
    padding: 1rem 1rem 0;
  }
  /* The panel of the tabs, with a box of its own (without one a screen reader may lose its role). As high as the room,
     for the views that fill it (`height: 100%`); a longer one grows past it and the landmark scrolls. The space below
     is an element after the content: the padding of the landmark would end with the panel, not with a longer view. */
  .view {
    block-size: calc(100% - 1rem);
  }
  .view::after {
    content: '';
    display: block;
    block-size: 1rem;
  }
  /* Room for the fields of a task in two columns. */
  :global(.kit-shell) {
    --shell-aside: 25rem;
  }
  .task-head {
    flex: 1;
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  /* Nothing stands in it yet. */
  :global(.kit-shell-status:empty) {
    display: none;
  }
  .note,
  .muted {
    color: var(--muted);
  }
  .solo {
    max-width: 60rem;
    margin: 0 auto;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1.25rem;
  }
  .centered {
    max-width: 38rem;
    margin: 3rem auto;
  }
  .banner {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.4rem 0.75rem;
    margin: 0 0 1rem;
    color: var(--warn);
  }
  .banner button {
    margin-inline-start: 0.5rem;
  }
  pre {
    background: var(--surface-2);
    border-radius: var(--radius);
    padding: 0.6rem 0.8rem;
    overflow: auto;
  }

  /* The page for the printer of a view (exportDom.printSheet) stands in the document only while the print dialog is
     open; while it does, nothing else is printed. Black on white whatever the theme: it is paper or a PDF. */
  :global(#view-print) {
    display: none;
  }
  @media print {
    :global(html.print-view body > *:not(#view-print)) {
      display: none !important;
    }
    /* With "background graphics" in the dialog a dark theme would print its page colour around the sheet. */
    :global(html.print-view),
    :global(html.print-view body) {
      background: white !important;
    }
    :global(html.print-view #view-print) {
      display: block;
      color: black;
      background: white;
      font-size: 10pt;
    }
    :global(#view-print h1) {
      font-size: 14pt;
      margin: 0 0 0.3em;
    }
    :global(#view-print h2) {
      font-size: 11pt;
      margin: 1em 0 0.3em;
      break-after: avoid;
    }
    :global(#view-print p) {
      margin: 0;
    }
    :global(#view-print table) {
      width: 100%;
      border-collapse: collapse;
      margin-top: 0.5em;
    }
    :global(#view-print th),
    :global(#view-print td) {
      border: 1px solid gray;
      padding: 0.15em 0.4em;
      text-align: left;
      vertical-align: top;
      /* A long id or a title without spaces breaks in the cell instead of widening the table past the page. */
      overflow-wrap: anywhere;
    }
    :global(#view-print tr) {
      break-inside: avoid;
    }
  }
</style>
