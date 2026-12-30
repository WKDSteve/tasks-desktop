-- How long the actions of the page take against a made-up vault of 200 open and 600 done tasks in 6 areas (app
-- `perf-hub-small` of .testing.lua, tools/sheet-perf-vault.mjs; three vaults in the settings of the hub). The same
-- steps against 1500 open and 4500 done tasks in 60 areas: perf-large.sheet.lua (the two files are the same from the
-- line `-- the steps` on; tools/sheet-perf-vault.test.mjs holds them to it). Numbers, not a check: each `measure` has
-- only a wide `max` that says "something hangs". Run it several times for the median and the spread:
--   testing sheets run --sheet perf-small --root . --repeat 5 --result
-- What each number is (all in ms of the page, `performance.now()` since the start of the navigation, or around an
-- action in the page without the driver):
--   start: ...            the start of the page: hello (and how many before the engine was ready), pairing, the list
--                         from the hub (snapshot), the vault list, the list drawn, the vault entries of the menu
--                         Project usable (that is the "choice of the vault" a person waits for); cold, with the vault
--                         just written and read the first time
--   start (warm): ...     the same start again, the page loaded anew in its tab after the first one (the hub has read
--                         the vault, the session is kept, no pairing, the chunks come from the cache of the browser):
--                         the start of a day with the app
--   api: ...              one request of the page to the hub, timed in the page: a write that changes nothing (the
--                         engine call alone, no scan after it), a status change, a new task, a task done, a task moved
--                         in its list and to another area (each of these is the answer of the hub; the scan runs behind
--                         it), a status change until a read of the list has it, a small board, one with a photo behind and one over 1 MiB
--                         (board_save and the scan), a read that needs the engine while nothing else runs, and the same
--                         read while a board with a photo is being saved
--   ui: ...               the same as a person does it, from the click to what the page shows: a new task through the
--                         capture dialog, a status changed in the detail, a board with a picture closed (saved), and
--                         the longest time the page could not run anything while that board was saved
--   engine anew: ...      the engine started anew on the vault it has read (its parses kept on disk), then the page
--                         loaded again on Today: the restart, and from the navigation to the first figure of what was
--                         finished and of the balance in the tile
-- The real vault and the installed app are compared by hand: tasks-desktop/abnahme-startzeit-und-whiteboard-speichern-am-echten-vault.
local ID = "tasks-desktop.perf-small"
local APP = "perf-hub-small"
local TITLE = "tasks-desktop: how long start, task writes and boards take (vault of 200 open tasks)"

-- the steps (the same in perf-small and perf-large)

local TARGET = "perf-00/perf-target"
local OTHER = "perf-00/perf-other"
-- Open like TARGET and never changed otherwise: a reorder needs both in one group (status), and OTHER flips to doing.
local TICK = "perf-00/perf-tick"
-- The longest a single action may take before the sheet says it hangs: a measure past it is red (the value is kept),
-- and each reading of a measure may take as long (its `timeout`, below; testing.nvim gives a reading 2 s without it).
local HANG = 60000
-- The start may take longer: with 6000 tasks the list came after 44 to 81 s (the first snapshot ran into the 30 s of
-- the engine, 2026-11-28).
local START = 5 * HANG

-- Helpers in the page, put there once after the start: requests of the page with its session, an operation of
-- tasks-ops/1, timing, a picture behind a board, the entries of the resource timing.
local HELPERS = [==[(() => {
  performance.setResourceTimingBufferSize(10000);
  const token = () => sessionStorage.getItem('tasks-desktop.session');
  const req = async (path, body) => {
    const init = { cache: 'no-store', credentials: 'omit', headers: { Authorization: 'Bearer ' + token() } };
    if (body !== undefined) {
      init.method = 'POST';
      init.headers['Content-Type'] = 'application/json';
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const r = await fetch(path, init);
    if (!r.ok) throw new Error(path + ': ' + r.status + ' ' + (await r.text()));
    return r.json();
  };
  let n = 0;
  const op = async (ops) => {
    const d = await req('/api/tasks/ops', { client_op_id: 'perf-' + Date.now() + '-' + n++, ops });
    const bad = d.results.find((e) => !e.ok);
    if (bad) throw new Error(JSON.stringify(bad));
    return d;
  };
  const timed = async (fn) => {
    const t = performance.now();
    await fn();
    return performance.now() - t;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // The first entry of the resource timing whose address matches, and its end since the start of the navigation.
  const entries = (re) => performance.getEntriesByType('resource').filter((e) => re.test(new URL(e.name).pathname));
  const first = (re) => {
    const e = entries(re)[0];
    if (!e) throw new Error('no request to ' + re);
    return e;
  };
  // A picture behind a board as a photo is: 1600 x 1000 of soft colours with grain, as a JPEG (the page makes every
  // picture at most 1600 on its longer edge, BoardEditor IMAGE_EDGE, at quality 0.85). `grain` decides its size: 6 is
  // about a photo of a whiteboard, 55 a picture as large as a busy photo gets. Always the same picture (seeded).
  const picture = async (kind, grain) => {
    const c = document.createElement('canvas');
    c.width = 1600;
    c.height = 1000;
    const g = c.getContext('2d');
    const img = g.createImageData(c.width, c.height);
    let s = 7;
    const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296;
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        img.data[i] = 120 + 100 * Math.sin(x / 210) + rnd() * grain;
        img.data[i + 1] = 120 + 100 * Math.cos(y / 170) + rnd() * grain;
        img.data[i + 2] = 120 + 90 * Math.sin((x + y) / 330) + rnd() * grain;
        img.data[i + 3] = 255;
      }
    g.putImageData(img, 0, 0);
    if (kind === 'url') return c.toDataURL('image/jpeg', 0.85);
    return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
  };
  // A write that must have changed a file: one that changed nothing would time no write of the engine at all.
  const changed = (d) => {
    if (!d.results.some((e) => (e.changed_ids ?? []).length > 0)) throw new Error('nothing changed: ' + JSON.stringify(d.results));
    return d;
  };
  const stroke = (y) => {
    const points = [];
    for (let i = 0; i <= 40; i++) points.push(200 + i * 30, y + Math.sin(i / 3) * 40, 0.6);
    return { tool: 'pen', color: 'text', width: 6, points };
  };
  // A board as the page saves it: its ink and an SVG preview (with the picture when there is one, as the page does
  // while the preview stays below 2 MB, ink.ts previewSvg).
  const board = (href) => {
    const page = { background: 'grid', strokes: [stroke(300), stroke(500), stroke(700)] };
    if (href) page.image = { href, x: 0, y: 0, w: 1600, h: 1000 };
    const ink = JSON.stringify({ schema: 'tasks-ink/1', pages: [page] });
    const paths = page.strokes.map((s) => '<path d="M' + s.points.filter((_, i) => i % 3 !== 2).join(' ') + '"/>').join('');
    const pic = href && href.length < 2 * 1024 * 1024 - 64 * 1024 ? '<image href="' + href + '" x="0" y="0" width="1600" height="1000"/>' : '';
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">' + pic + paths + '</svg>';
    return { ink, svg };
  };
  let boards = 0;
  const boardBody = (id, href) => {
    const b = board(href);
    const name = 'perf-' + (href ? 'photo' : 'small') + '-' + Date.now() + '-' + boards++;
    return JSON.stringify({ id, name, ink: b.ink, svg: b.svg });
  };
  const saveBoard = async (id, href) => {
    const d = await req('/api/tasks/board', boardBody(id, href));
    if (!d.results?.[0]?.ok) throw new Error(JSON.stringify(d));
    return d;
  };
  // The answer of the hub to a board as a number: its HTTP status, or 0 when the request did not get one (the connection
  // was closed while the body was sent).
  const boardStatus = async (id, href) => {
    const body = boardBody(id, href);
    window.__boardBytes = body.length;
    try {
      const r = await fetch('/api/tasks/board', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'omit',
        headers: { Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' },
        body,
      });
      return r.status;
    } catch {
      return 0;
    }
  };
  // The status the next change sets on a task that is open at first: doing, open, doing, ...
  let flip = 'open';
  window.__perf = {
    req, op, changed, timed, sleep, entries, first, picture, boardBody, saveBoard, boardStatus,
    flip: () => (flip = flip === 'doing' ? 'open' : 'doing'),
  };
  return true;
})()]==]

-- A request of the page to the hub, timed in the page: `body` is JavaScript that awaits what is timed.
local function api(name, body, unit, hang)
  return {
    measure = "(async () => { const p = window.__perf; " .. body .. " })()",
    name = name,
    unit = unit or "ms",
    max = hang or HANG,
    timeout = hang or HANG,
  }
end

-- The resource timing of a request of the start, since the start of the navigation; `label` names the start.
local function start(label, name, re, field)
  return {
    measure = "window.__perf.first(" .. re .. ")." .. field,
    name = label .. " - " .. name,
    unit = "ms",
    max = START,
  }
end

-- The time travel of the timeline "actual" (concept D8: about 60 frames a second): played from its first day in mode
-- smooth at `speed`, the frames the page drew in two seconds, divided by two. The page counts its own frames.
local function travel(speed)
  return {
    measure = [==[(async () => {
      const travel = document.querySelector('[data-timetravel]');
      const speed = travel.querySelector('[data-timetravel-speed]');
      speed.value = ']==]
      .. speed
      .. [==[';
      speed.dispatchEvent(new Event('change', { bubbles: true }));
      travel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 600));
      const play = travel.querySelector('[data-timetravel-play]');
      play.click();
      let n = 0;
      const t = performance.now();
      await new Promise((done) => {
        const frame = () => {
          n += 1;
          if (performance.now() - t < 2000) requestAnimationFrame(frame);
          else done();
        };
        requestAnimationFrame(frame);
      });
      if (play.dataset.playing === 'true') play.click();
      return n / ((performance.now() - t) / 1000);
    })()]==],
    name = "ui - time travel frames per second at " .. speed .. "x",
    unit = "fps",
    max = 1000,
    timeout = HANG,
  }
end

-- The steps of a start of the page, from the menu bar there to the list drawn and the vault entries usable, and its
-- measures, named "<label> - ...". `pairing`: the start that exchanges the code of the link for a session.
local function start_steps(label, pairing)
  local steps = {
    {
      click = 'button.mb-trigger[data-for="project"]',
      note = "the menu Project open while the page starts",
    },
    {
      -- Each part is noted the first time it holds (the wait asks often): the list drawn, and the vault entries of the
      -- menu, all three there and none disabled (they are disabled until the list is read).
      wait = [==[(() => {
          const s = (window.__seen ??= {});
          const now = performance.now();
          if (s.list === undefined && document.querySelectorAll('.rows .line').length > 0) s.list = now;
          const radios = [...document.querySelectorAll('[data-menu="project"] [role="menuitemradio"]')];
          if (s.vaults === undefined && radios.length === 3 && radios.every((r) => !r.disabled)) s.vaults = now;
          return s.list !== undefined && s.vaults !== undefined;
        })()]==],
      timeout = START,
      note = "the list is drawn and the three vaults can be chosen in the menu",
    },
    { press = "Escape", note = "the menu closed" },
    { expect = HELPERS, note = "the helpers of the measures" },
    {
      measure = "performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd",
      name = label .. " - page loaded (DOMContentLoaded)",
      unit = "ms",
      max = START,
    },
    start(label, "hello answered (first)", "/\\/api\\/tasks\\/hello$/", "responseEnd"),
    {
      measure = "window.__perf.entries(/\\/api\\/tasks\\/hello$/).filter((e) => e.startTime < window.__seen.list).length",
      name = label .. " - hello calls until the list",
      unit = "calls",
    },
  }
  if pairing then
    steps[#steps + 1] =
      start(label, "paired (session exchanged)", "/\\/auth\\/exchange$/", "responseEnd")
  else
    -- The page is loaded again with the code of the link still in its address: the kept session must win, or this would
    -- be a second pairing and no warm start.
    steps[#steps + 1] = {
      measure = "window.__perf.entries(/\\/auth\\/exchange$/).length",
      name = label .. " - pairings (none with the kept session)",
      unit = "calls",
      max = 0,
    }
  end
  local rest = {
    start(label, "snapshot answered", "/\\/api\\/tasks\\/snapshot$/", "responseEnd"),
    {
      measure = "(() => { const e = window.__perf.first(/\\/api\\/tasks\\/snapshot$/); return e.responseEnd - e.requestStart })()",
      name = label .. " - snapshot request to answer",
      unit = "ms",
      max = START,
    },
    start(label, "vault list answered", "/\\/api\\/vaults$/", "responseEnd"),
    { measure = "window.__seen.list", name = label .. " - list drawn", unit = "ms", max = START },
    {
      measure = "window.__seen.vaults",
      name = label .. " - vault entries of the menu usable",
      unit = "ms",
      max = START,
    },
  }
  for i = 1, #rest do
    steps[#steps + 1] = rest[i]
  end
  return steps
end

-- `list` with the steps of each of `more` after it (a sheet loads without the globals of Lua: no table.insert).
local function append(list, more)
  for i = 1, #more do
    list[#list + 1] = more[i]
  end
  return list
end

local CAPTURE = 'dialog[aria-labelledby="capture-title"]'
local BOARD = "dialog.board"

local sheet = {
  id = ID,
  task = "tasks-desktop/sheet-dauer-der-button-aktionen-messen-start-task-whiteboard",
  title = TITLE,
  engine = "browser",
  app = APP,
  sizes = { { cols = 1200, rows = 900 } },
  steps = append(
    append(
      append(
        append({
          -- the start: the link of the hub (a pairing code), the list with the target task open
          {
            open = "${link}&view=list&open=" .. TARGET,
            note = "the page, as a click in the hub opens it",
          },
          {
            wait = "document.querySelector('button.mb-trigger[data-for=\"project\"]') !== null",
            timeout = 30000,
            note = "the menu bar is there",
          },
        }, start_steps("start", true)),
        {
          -- The start once more, with a vault the hub has read (the scan of the first start): the page loaded again in the
          -- same tab, its session kept, as a person opens the page while the hub runs (the cache of the browser is warm too: the
          -- chunks of the page come from it). The first start is the cold case (the
          -- vault written just before, read the first time under the virus scanner); this one is what a day with the app
          -- looks like (tasks-desktop/perf-messungen-auf-ruhiger-maschine).
          {
            expect = "(setTimeout(() => location.reload(), 0), true)",
            note = "the page loaded again",
          },
          {
            wait = "window.__perf === undefined && document.querySelector('button.mb-trigger[data-for=\"project\"]') !== null",
            timeout = 30000,
            note = "the menu bar of the page loaded again is there",
          },
        }
      ),
      start_steps("start (warm)", false)
    ),
    {
      -- the hub alone, from the page: how long a write takes until the hub answers (the engine writes; since 2b4ef69c
      -- the scan runs behind the answer, so the names say "hub answer", no longer "engine and scan", from 2026-12-12 on)
      api(
        "api - write without a change (engine only)",
        "const t = performance.now(); const d = await p.op([{ op: 'set', id: '"
          .. TARGET
          .. "', patch: { status: 'open' } }]); "
          .. "if ((d.results[0].changed_ids ?? []).length > 0) throw new Error('it changed: ' + JSON.stringify(d.results[0])); "
          .. "return performance.now() - t;"
      ),
      api(
        "api - status change (hub answer)",
        "return p.timed(async () => p.changed(await p.op([{ op: 'set', id: '"
          .. OTHER
          .. "', patch: { status: p.flip() } }])));"
      ),
      -- What the person waits for after a write: the answer and then the next read of the list that has the change (the
      -- scan runs behind the answer, so a read right after it may still show the old status; it is asked again).
      api(
        "api - status change until a read of the list has it",
        "const want = p.flip(); return p.timed(async () => { p.changed(await p.op([{ op: 'set', id: '"
          .. OTHER
          .. "', patch: { status: want } }])); "
          .. "for (;;) { const s = await p.req('/api/tasks/snapshot'); "
          .. "if ((s.tasks ?? []).some((t) => t.id === '"
          .. OTHER
          .. "' && t.status === want)) return; await p.sleep(20); } });"
      ),
      api(
        "api - new task (hub answer)",
        "return p.timed(async () => p.changed(await p.op([{ op: 'new', area: 'perf-00', title: 'Perf new ' + Date.now() }])));"
      ),
      api(
        "api - task done (hub answer)",
        "const made = await p.op([{ op: 'new', area: 'perf-00', title: 'Perf done ' + Date.now() }]); "
          .. "const id = made.results[0].id; "
          .. "const preview = await p.req('/api/tasks/done_preview?id=' + id); "
          .. "return p.timed(async () => p.changed(await p.op([{ op: 'done', id, confirm: preview.confirm }])));"
      ),
      -- A task moved: to another place in its list (a drag in the list or on the board, `reorder`; TICK goes before and
      -- after TARGET in turn, so every run writes), and to another area (`move_area`: the file is renamed and every place
      -- that names the old id is written; a new task each run, so nothing names it and the vault does not fill up).
      api(
        "api - task reordered (hub answer)",
        "window.__before = !window.__before; const where = window.__before ? { before: '"
          .. TARGET
          .. "' } : { after: '"
          .. TARGET
          .. "' }; "
          .. "return p.timed(async () => p.changed(await p.op([{ op: 'reorder', id: '"
          .. TICK
          .. "', ...where }])));"
      ),
      api(
        "api - task moved to another area (hub answer)",
        "const made = await p.op([{ op: 'new', area: 'perf-00', title: 'Perf move ' + Date.now() }]); "
          .. "const id = made.results[0].id; "
          .. "return p.timed(async () => p.changed(await p.op([{ op: 'move_area', id, to_area: 'perf-01' }])));",
        "ms",
        -- a move writes every file that names the task: with 6000 tasks it took longer than a minute (2026-11-28)
        5 * HANG
      ),
      api("api - small board saved", "return p.timed(() => p.saveBoard('" .. OTHER .. "', null));"),
      api(
        "api - board with a photo saved",
        "const href = await p.picture('url', 6); window.__href = href; return p.timed(() => p.saveBoard('"
          .. OTHER
          .. "', href));"
      ),
      api(
        "api - request size of the board with a photo",
        "return p.boardBody('" .. OTHER .. "', window.__href).length / 1024;",
        "KiB"
      ),
      api(
        "api - engine read while idle",
        "return p.timed(() => p.req('/api/tasks/done_preview?id=' + '" .. TARGET .. "'));"
      ),
      api(
        "api - engine read while a photo board saves",
        "const saving = p.saveBoard('"
          .. OTHER
          .. "', window.__href); await p.sleep(30); "
          .. "const ms = await p.timed(() => p.req('/api/tasks/done_preview?id=' + '"
          .. TARGET
          .. "')); await saving; return ms;"
      ),
      -- A board whose request is larger than 1 MiB (a busy photo: the page lets its preview reach 2 MB): `board` is an
      -- upload path with its own limit (crates/tasks-hub/src/server/boards.rs `within_board`), not the 1 MiB of the other
      -- API bodies. The number is the HTTP status (200), 413 if the general limit caught it again, or 0 when the browser
      -- saw the connection closed; `max` holds it to 200.
      {
        measure = "(async () => { const p = window.__perf; const href = await p.picture('url', 55); window.__bigHref = href; "
          .. "return p.boardStatus('"
          .. OTHER
          .. "', href); })()",
        name = "api - answer to a board over 1 MiB (HTTP status)",
        unit = "status",
        min = 200,
        max = 200,
      },
      {
        measure = "window.__perf.timed(() => window.__perf.saveBoard('"
          .. OTHER
          .. "', window.__bigHref))",
        name = "api - board over 1 MiB saved",
        unit = "ms",
        max = HANG,
      },
      {
        measure = "window.__boardBytes / 1024",
        name = "api - request size of that board",
        unit = "KiB",
      },

      -- as a person does it: from the action to what the page shows
      {
        expect = "(() => { const b = [...document.querySelectorAll('button.row')].find((r) => r.textContent.includes('"
          .. TARGET
          .. "')); if (b) b.dataset.perfTarget = ''; return b !== undefined; })()",
        note = "the row of the target task",
      },
      { click = "button.row[data-perf-target]", note = "its detail opened, as a person does" },
      {
        wait = "document.querySelector('[data-task-detail] select[data-field=\"status\"]') !== null",
        timeout = 10000,
        note = "the detail of the target task",
      },
      {
        measure = [==[(async () => {
        const select = document.querySelector('[data-task-detail] select[data-field="status"]');
        const title = () => document.querySelector('[data-task-detail] [data-field="title"]');
        const want = select.value === 'doing' ? 'open' : 'doing';
        const t = performance.now();
        select.value = want;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        const answered = () => window.__perf.entries(/\/api\/tasks\/ops$/).some((e) => e.startTime >= t);
        while (!(answered() && title() && !title().readOnly)) {
          if (performance.now() - t > 30000) throw new Error('the write was not answered in 30 s');
          await new Promise((r) => setTimeout(r, 5));
        }
        return performance.now() - t;
      })()]==],
        name = "ui - status changed in the detail",
        unit = "ms",
        max = HANG,
      },
      {
        click = '[data-task-detail] [data-attach="board"]',
        note = "a new board of the target task",
      },
      { wait = "document.querySelector('" .. BOARD .. "')?.open === true", timeout = 10000 },
      {
        -- The picture through the file field of the board, as a person picks a photo.
        expect = [==[(async () => {
        const blob = await window.__perf.picture('blob', 6);
        const input = document.querySelector('dialog.board input[type="file"]');
        const dt = new DataTransfer();
        dt.items.add(new File([blob], 'photo.jpg', { type: 'image/jpeg' }));
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()]==],
        note = "a photo behind the board",
      },
      {
        wait = "document.querySelector('dialog.board svg[role=\"img\"] image') !== null",
        timeout = 10000,
        note = "the picture is on the board",
      },
      {
        measure = [==[(async () => {
        const d = document.querySelector('dialog.board');
        const surface = d.querySelector('svg[role="img"]');
        const box = surface.getBoundingClientRect();
        const at = (f) => ({ clientX: box.x + box.width * f, clientY: box.y + box.height * 0.5 });
        const base = { pointerType: 'pen', pointerId: 21, isPrimary: true, bubbles: true, button: 0, buttons: 1, pressure: 0.7 };
        surface.dispatchEvent(new PointerEvent('pointerdown', { ...base, ...at(0.3) }));
        for (const f of [0.35, 0.4, 0.45, 0.5, 0.55, 0.6]) surface.dispatchEvent(new PointerEvent('pointermove', { ...base, button: -1, ...at(f) }));
        surface.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0, pressure: 0, ...at(0.6) }));
        // The page while the board is saved: the longest gap of a timer that asks every 10 ms, and the long tasks.
        let stall = 0;
        let last = performance.now();
        let ticking = true;
        const tick = () => {
          const now = performance.now();
          stall = Math.max(stall, now - last - 10);
          last = now;
          if (ticking) setTimeout(tick, 10);
        };
        setTimeout(tick, 10);
        const t = performance.now();
        d.querySelector('header button').click();
        while (d.isConnected && d.open && performance.now() - t < 30000) await new Promise((r) => setTimeout(r, 5));
        if (d.isConnected && d.open) throw new Error('still open after 30 s: ' + d.textContent.slice(0, 200));
        const ms = performance.now() - t;
        ticking = false;
        window.__stall = stall;
        return ms;
      })()]==],
        name = "ui - board with picture closed (saved)",
        unit = "ms",
        max = HANG,
      },
      {
        measure = "window.__stall",
        name = "ui - longest stall of the page while saving",
        unit = "ms",
      },
      -- The write of the board settled (the title of the detail is read only until the list is read again, as
      -- ui/e2e/app.spec.ts settled() asks): a task created while a write is on its way is not sent, and the capture
      -- dialog closes all the same.
      {
        wait = "(() => { const t = document.querySelector('[data-task-detail] [data-field=\"title\"]'); "
          .. "return t !== null && !t.readOnly; })()",
        timeout = HANG,
        note = "the write of the board settled",
      },
      -- The float of the target task closed first, as ui/e2e/app.spec.ts capture() does (closeFloat).
      {
        click = "[data-shell-close=aside]",
        note = "the float of the target task closed",
      },
      { wait = "document.querySelector('[data-task-detail]') === null", timeout = 10000 },
      { press = "c", note = "the capture dialog" },
      {
        wait = "document.querySelector('" .. CAPTURE .. "')?.open === true",
        timeout = 10000,
      },
      {
        measure = [==[(async () => {
        const d = document.querySelector('dialog[aria-labelledby="capture-title"]');
        const title = d.querySelector('input[type="text"][maxlength="300"]');
        const name = 'Perf capture ' + Date.now();
        title.value = name;
        title.dispatchEvent(new Event('input', { bubbles: true }));
        const area = d.querySelector('select[required]');
        area.value = 'perf-00';
        area.dispatchEvent(new Event('change', { bubbles: true }));
        const t = performance.now();
        d.querySelector('button[type="submit"]').click();
        // Made: the dialog is closed and the new task is open in its detail (as ui/e2e/app.spec.ts capture()).
        const made = () => !(d.isConnected && d.open) && [...document.querySelectorAll('[data-task-detail] .task-title')].some((e) => e.textContent === name);
        while (!made() && performance.now() - t < 30000) await new Promise((r) => setTimeout(r, 5));
        if (!made()) throw new Error('not made in 30 s: ' + (d.isConnected && d.open ? d.textContent.slice(0, 200) : 'dialog closed') + '; connected ' + d.isConnected + ', open dialogs ' + document.querySelectorAll('dialog[open]').length + ', ops ' + window.__perf.entries(/\/api\/tasks\/ops$/).filter((e) => e.startTime >= t).length + ', title field ' + title.value);
        return performance.now() - t;
      })()]==],
        name = "ui - new task (Create to dialog closed)",
        unit = "ms",
        max = HANG,
      },
      { press = "Escape", note = "the float of the new task closed" },
      -- the tile Today: what the engine answers for the finished tasks of a day, a week and a month (one entry: the
      -- figures are the engine's over all that match; the made-up tasks were finished in 2025 and 2026), also by the day
      -- made, and how long the page takes to show the figure of a month turned to
      api(
        "api - finished of a day (limit 1)",
        "return p.timed(() => p.req('/api/tasks/finished?since=2026-03-02&until=2026-03-02&limit=1&offset=0'));"
      ),
      api(
        "api - finished of a week (limit 1)",
        "return p.timed(() => p.req('/api/tasks/finished?since=2026-03-02&until=2026-03-08&limit=1&offset=0'));"
      ),
      api(
        "api - finished of a month (limit 1)",
        "return p.timed(() => p.req('/api/tasks/finished?since=2026-03-01&until=2026-03-31&limit=1&offset=0'));"
      ),
      api(
        "api - made in a month and finished (limit 1)",
        "return p.timed(() => p.req('/api/tasks/finished?window=created&since=2026-03-01&until=2026-03-31&limit=1&offset=0'));"
      ),
      {
        expect = "(() => { location.hash = '#view=today'; return true; })()",
        note = "the page Today, by its link in the same page",
      },
      {
        wait = 'document.querySelector(\'section[data-tile="daily"] [data-popup="period"]\') !== null',
        timeout = 30000,
      },
      {
        click = 'section[data-tile="daily"] [data-popup="period"]',
        note = "the periods of the tile",
      },
      {
        click = 'section[data-tile="daily"] input[name="daily-mode"][value="month"]',
        note = "a month",
      },
      { press = "Escape", note = "the periods closed" },
      {
        measure = [==[(async () => {
        const p = window.__perf;
        const tile = document.querySelector('section[data-tile="daily"]');
        const range = tile.querySelector('[data-range]').textContent;
        const t = performance.now();
        tile.querySelector('[data-turn="prev"]').click();
        for (;;) {
          const now = tile.querySelector('[data-range]').textContent;
          const n = (tile.querySelector('li[data-figure="finished"] .num')?.textContent ?? '').trim();
          if (now !== range && /^\d+$/.test(n)) return performance.now() - t;
          if (performance.now() - t > 60000) throw new Error('no figure for ' + now + ': ' + n);
          await p.sleep(10);
        }
      })()]==],
        name = "ui - tile Today figure of a month turned back",
        unit = "ms",
        max = HANG,
      },
      -- the time travel in the timeline "actual": how smoothly it plays over all the tasks of the vault
      {
        expect = "(() => { location.hash = '#view=timeline'; return true; })()",
        note = "the timeline, by its link in the same page",
      },
      { wait = "document.querySelector('[data-timeline-mode]') !== null", timeout = 30000 },
      {
        expect = "(() => { const el = document.querySelector('[data-timeline-mode]'); el.value = 'actual'; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()",
        note = "the mode actual",
      },
      {
        wait = "document.querySelector('[data-timetravel-date]') !== null && Number(document.querySelector('[data-timetravel-lanes]')?.dataset.timetravelLanes) > 0",
        timeout = HANG,
        note = "the player and its lanes are there",
      },
      travel("1"),
      travel("8"),
      -- a new engine on a vault that was read before: the engine started anew (what the button "Restart engine" does; a
      -- sheet cannot start the hub itself again), which takes the parses the last one kept on disk, and the page loaded
      -- again on Today at once: how long until the tile shows its first figures. Last, since it takes the helpers away.
      {
        measure = [==[(async () => {
        const p = window.__perf;
        const t = performance.now();
        const d = await p.req('/api/tasks/control', { action: 'restart_engine' });
        const took = performance.now() - t;
        if (!d.engine.ready) throw new Error('the new engine is not ready: ' + JSON.stringify(d));
        location.hash = '#view=today';
        setTimeout(() => location.reload(), 0);
        return took;
      })()]==],
        name = "engine anew - control answered",
        unit = "ms",
        max = HANG,
      },
      {
        -- Each figure is noted the first time it is there (a dash stands for it until then).
        wait = [==[(() => {
          if (window.__perf !== undefined) return false;
          const s = (window.__figures ??= {});
          const now = performance.now();
          const text = (f) =>
            (document.querySelector('section[data-tile="daily"] li[data-figure="' + f + '"] .num')?.textContent ?? '').trim();
          if (s.finished === undefined && /^(≥ )?\d+$/.test(text('finished'))) s.finished = now;
          if (s.balance === undefined && /^(≥ )?[+-]?\d+$/.test(text('balance'))) s.balance = now;
          return s.finished !== undefined && s.balance !== undefined;
        })()]==],
        timeout = START,
        note = "the tile Today of the page loaded again shows what was finished and the balance",
      },
      {
        measure = "window.__figures.finished",
        name = "engine anew - tile Today finished",
        unit = "ms",
        max = START,
      },
      {
        measure = "window.__figures.balance",
        name = "engine anew - tile Today balance",
        unit = "ms",
        max = START,
      },
    }
  ),
}

-- Every measure may take as long as an action may before it hangs: the plan of the runner grows with it.
-- (a sheet loads without the globals of Lua: no ipairs)
for i = 1, #sheet.steps do
  local step = sheet.steps[i]
  if step.measure and not step.timeout then
    step.timeout = HANG
  end
end

return sheet
