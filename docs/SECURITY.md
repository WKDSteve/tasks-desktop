# Security of the local server

`tasks-hub` is a web server on your own machine. Anything on the machine, and
any web page you open in a browser, can try to talk to it. This page says
what the server does about that, and what it does not.

The numbers (T1 to T10, "rule N") refer to the maintainer's design notes. The
guard, the pairing, the sessions and the engine seam are those of
[appkit](https://github.com/WKDSteve/appkit) (its `SECURITY.md` says what holds for every app);
this page adds what is the tasks hub's own. The security matrix is written in
`appkit-testkit` and run for this hub by `crates/hub-testkit/tests/it/security.rs`; other tests
named here are in `crates/hub-testkit/tests/it/` unless another file is given.

## What a request has to pass

Every request goes through one guard, in this order. A refusal stops there.

| # | Check | Refusal | Why |
|---|---|---|---|
| 1 | `Host` is exactly `127.0.0.1:PORT`, `localhost:PORT` or `[::1]:PORT` (one header, ASCII) | 403 / 400 | DNS rebinding |
| 2 | `Content-Length` is a number and not over 1 MiB (1 KiB for the two pairing routes, which take a few bytes) | 413 / 400 | memory |
| 3 | `Origin`, if sent, is exactly one of the three origins; `Sec-Fetch-Site`, if sent, is `same-origin` or `none` | 403 | cross-site requests |
| 4 | the method is one the route knows (no `OPTIONS`, no CORS) | 405 | no cross-origin access at all |
| 5 | a mutation without `Origin` is a program client: it must carry a credential and must not send `Sec-Fetch-Site` | 403 | a browser always sends `Origin` with a POST |
| 6 | at most 60 mutations in 10 s; at most 10 pairing attempts in 60 s | 429 | guessing |
| 7 | the credential the route needs | 401 | see below |
| 8 | a mutation is `application/json` | 415 | no form posts |

Around that: the server binds loopback only and refuses any other address (the one other listener, for a calendar
program, is off by default and on loopback too, unless the person opens it to the local network, see `time_feed` below);
at most 64 connections; a client has 10 s to send its request head; the
request line and headers together are at most 8 KiB; a request has 30 s.

Every answer carries `X-Content-Type-Options: nosniff`, `Referrer-Policy:
no-referrer`, `Cache-Control: no-store` and `Cross-Origin-Resource-Policy:
same-origin`. The page also carries a restrictive `Content-Security-Policy`;
the strict policy with Trusted Types arrives with the user interface.

`no-store` is on the files of the page too, hashed ones included: the hub is a local program, so a cache saves a
millisecond and an old page could outlive an update (`docs/PERFORMANCE.md`, "Caching of the page's files").
A text file of the phone page may be sent as its gzip version, made when the hub was built: only to a request that accepts
gzip, with `Content-Encoding` and `Vary: Accept-Encoding`, the same `Content-Type`, `nosniff` and `no-store`. The page's
files hold no secret, and nothing the person or the hub sends is ever compressed with them.

Routes are classified by their raw path. Everything under `/api/` needs a
session unless it is on the short list below, so a route that is added later
is closed until someone opens it on purpose; a path with percent escapes or
a trailing slash is not the list's path and needs a session too. A path
outside `/api/` that is not the page is answered "not found" by the guard
itself and never reaches the router.

## Credentials

| Credential | What it is | What it allows |
|---|---|---|
| none | | the placeholder page, `GET /api/tasks/hello` (version, instance id, whether the engine is ready, a short problem code; no task, no area, no path) |
| pairing code | 128 bits, one use, 60 s | `POST /auth/exchange` for a session token |
| session token | 256 bits, in the memory of the hub only, at most 16 open | the data routes: `GET /api/tasks/snapshot`, `task?id=`, `next`, `areas`, `about`, `finished`, `waits`, `order`, `lists`, `groupings`, `views`, `links`, `sheet_snap?name=` (below), `events` (and the other reads of the engine), and `POST /api/tasks/rescan` |
| sign-out | the bar shows **Sign out** in every view of the hub's page (not in the web variant): `POST /api/session/logout` ends the session, the token is dead and every open event stream of it ends at once (`events.rs` waits for `SessionEnd`); the page then asks for pairing, also when the hub does not answer. A session has no idle limit and no maximum age (loopback, one person, in the memory of the hub only): it ends with the sign-out, when its device is revoked, when it is the oldest of 16 and another one opens, or when the hub restarts. | `crates/hub-testkit/tests/it/events.rs`; `ui/src/lib/app.test.ts`; `ui/e2e/signout.spec.ts` |
| control secret | 256 bits, in `control.secret` | `POST /api/control/pair`: mint a pairing code. Nothing else. |

Comparisons are constant time and look at every stored entry. Secrets come
from the operating system's random source and never print themselves. The
answer for an unknown, a spent and an expired code is the same.

### How a browser gets a session

1. `tasks-hub link` (and `open`, which opens that link) reads `hub.json` and `control.secret` from the config
   folder, checks that the program on the port is this hub (same instance
   id) before it sends the secret anywhere, and asks for a pairing code.
2. It prints `http://127.0.0.1:PORT/#pair=<code>`. The code is in the URL
   *fragment*: a browser does not send it to the server or in a `Referer`.
3. The page takes the code out of the fragment, calls `/auth/exchange` and
   keeps the token in memory.

A pairing code is never handed out by an open endpoint. The only way to get
one is to be a program that can read `control.secret`.

### The control secret file

`<config>/tasks-desktop/control.secret` is the one thing that lets a local
program ask for access. It is protected by the rights of your account:

* Unix: mode `0600`, set when the file is created and again afterwards.
* Windows: every inherited right is removed and the file is given to the
  current user alone (`icacls /inheritance:r`). The inherited list of a
  folder is not trusted: on the development machine it named a sandbox group
  with the right to change the file. If the rights cannot be set, the hub
  does not start.

`hub.json` (port, process id, version, instance id) holds no secret.

## The data routes

They sit under `/api/`, so the guard has asked for a session before a
handler runs. They hand on the documents of the engine as it wrote them
(the contract promises no path of this machine in any of them) and add one
thing, the data class of an area.

* `snapshot` has the `digest` of the document as its `ETag`; a client that
  sends `If-None-Match` gets `304`. The hub holds one snapshot and serves it
  from memory; it is replaced when the vault changed (below), and a client
  that asks while it is being replaced waits for that one answer. It is the
  one route with a time limit of its own past the guard's 30 s
  (`GuardRules::with_long_path`, 210 s): it waits for the scan of the vault,
  whose first run on a large vault takes minutes; every check of the guard
  applies as to any other route.
* `events` is a server-sent event stream: a `hello` with where the stream
  stands and whether the vault has a marker file (`tasks-vault.json`: there
  or not, its layout version), then one `tasks` event per change with the ids that were changed,
  added or removed (ids only: no title, no path), a heartbeat every 15
  seconds, and a `resync` for a client that was too slow. A change of the
  finished tasks only (the Backlogs, which the snapshot does not hold) is a
  `finished` event with a count (no id, no path), one of the calendar
  entries (`<area>/TIME`, `<area>/STUDY`) a `time` event of the same
  form. An event is a hint, not a diff: the client reads the snapshot
  again. There is no replay. A
  session may hold four streams (`429` beyond that). The session is looked
  at again with every message: a stream ends with its session (the oldest
  of the sixteen is closed when newer ones open), within one heartbeat.
* `rescan` (POST) asks for a full scan now, for a client that got the focus
  back; many asks are one scan.
* `task?id=<area>/<slug>`: the id is two plain names of letters, digits,
  `.`, `_` and `-`. Nothing else reaches the engine; whether the task exists
  is the engine's answer (404).
* `next?n=&actor=&area=&not_category=`: a number from 0 to 10 and plain
  names; `not_category` up to 16 words of small letters joined by dots
  (`learning.docs`), passed on as a list (which words are categories, the
  engine says). A phone is not told `left_out`: the engine counts it over
  the whole vault.
* A query that is not plain, repeated or unknown is `400`. A route that
  takes no query refuses one.
* Engine refusals keep their code (`not_found` is 404, `conflict` 409, ...),
  cut to a lowercase word and one line of at most 512 characters;
  every other failure is told as `engine_failed` without detail; the detail
  goes to the terminal of whoever runs the hub. A write that ended without
  an answer is `outcome_unknown`.
* No engine (not set up): `503 engine_unavailable` with a short problem code,
  and `hello` still answers, so a page can say what is missing.
* A marker file the engine refuses (`tasks-vault.json`) is the problem
  `vault_invalid`: nothing of the vault is read or written. The watcher looks
  at the file, so an open page is told at once (`status` on the stream) and
  no list of before is served any more. The engine's
  reason (one line, it names a key or a version, no path) is in `about`
  only, which needs a session, and the page leaves it out of the bug report.

## How a change is seen

A file watcher (`notify`, the stable 8.x line) watches the vault and says
only "something that matters changed"; what matters is decided by path:
`.md` files in `ROADMAP/tasks` (folder tasks too), `ROADMAP/plans`,
`Backlog/FEATURES` and `Backlog/TASKS`, the saved views (`.md` files directly
in `ROADMAP/views`, which the engine counts in the `views_rev` of the snapshot,
so a view changed by a pull reaches an open page by the next event), and the
entries of the vault root that are folders and not hidden (a new area). A folder task is moved and
renamed as a whole (`done`, `move_area`), and the system then reports the
folder and not the files in it: so an entry directly in those folders counts
when it is a folder, or when it is gone. Leftovers of tools
(`*.tasks-tmp.*`, `*.frontmatter.*`, lock files, backups, swap files, Vim's
`4913`, sync conflicts) and the folder events Windows adds for a changed
folder do not count. After 300 ms of quiet there is **one** scan by the
engine, however many files changed. A state that a tool is in the middle of
changing (a duplicate id while a task is being finished, an unreadable file
during an editor's save) is read once more after half a second before it is
shown. The watcher asks the file system about a path only when the place of
the path could matter at all: a vault that is a git repository makes
hundreds of events under `.git`.

Events can be lost: the watcher may drop some under a burst, and one that
says so (an overflowing queue on Linux and macOS) or fails tells the hub to
rescan. Windows drops them without saying. The net under that is a full scan
every 45 seconds **while an event stream is open**: that is who would miss a
change. With no stream open nothing is scanned for nobody (a scan of a real
vault of 600 tasks takes about a second of Neovim); the held snapshot has an
age (two minutes), and a request that finds it older reads the vault again.
A client that comes back to the foreground asks for a rescan (`POST
/api/tasks/rescan`) instead of trusting what it holds.

A read by the engine writes nothing into the vault (a test holds that): a
scan that did would wake itself again.

## Data classes (`areas.json`)

`<config>/areas.json`, per device, never in the vault (the vault is synced
and changed by pull requests). Each area is `public`, `internal` or
`private`; an area with no entry is **unclassified**, and an unclassified
area is released for nothing in the table below.

**The calendar entries are not filtered by these classes:** the calendar file
(`time_export`) and the calendar address (`time_feed`, below) hold the entries of
every area, the `private` and unclassified ones too, and so do the calendars of the
tasks, the meetings and the private study time. They hold times, and *busy*
instead of the titles until the person chooses the titles; with titles chosen, the
titles of those areas leave the hub as well.

| Class | Another panel | A cloud runner | A cache of the client | An export of the page |
|---|---|---|---|---|
| `public`, `internal` | yes | yes (after a consent, later) | yes | yes |
| `private` | no | no | no | only after a question |
| unclassified | no | no | no | only after a question |

An export (a file the browser saves, the clipboard, the page for the printer or a PDF) leaves the app: before one takes
anything of a private or unclassified area, the page asks, names these areas, and exports everything, only the released
areas (and says how many tasks stayed) or nothing, as the person says. The answer holds for that one export and the areas
it named; it is not kept, and it releases nothing for the browser's cache. Until the classes are read after a start (or
when the hub cannot tell them) nothing is exported. The id of a plan or a saved view kept in an area that was
not let go names that area: it is in neither the name of the file, nor the `view` of a JSON export, nor the `plan` field
of a task of a public area in that plan, nor the name of a group of a view grouped by plan (it is called a plan of a
private area).
The page for the printer names the filters of the list on top, but no chip of such an area or plan, and the words of
the search only when no task of such an area has them (else it says only that a search narrows the list); a saved
view kept in such an area is called by the word for views, not by its title.

The file may name a `"default"` class: the owner's explicit choice for every
area it has no entry for (a new area then needs no decision, and an entry
still wins). It is a per-device choice like the rest of the file and absent
by default, so nothing is released that nobody said.

The user always sees every area on this machine; `GET /api/tasks/areas`
adds `data_class` to each and lists `unclassified` and `private`, so a new
area shows up as a decision to make instead of a quiet default.

Schema 1 (`"schema": 1`, keys are area names) is the classes of the vault `main`. Schema 2 keys an entry by
`<vault>:<area>` and may give a vault its own `default` (`"vaults": {"work": {"default": "internal"}}`): two vaults
may have an area of the same name, and one class table by name would release the private one because the other is
public. A vault the file does not name has every area unclassified; it never takes over `main`.

A file that exists and is not valid stops the hub from starting: a typo must
not become "everything unclassified" without anyone seeing it. The file is
read at start and again each time a vault is chosen (or the folder of the vault that is read is changed), and
the classes of that vault replace the old ones with the engine and the snapshot. A file that has become invalid
stops that choice (nothing changes; the page is told `areas_unreadable`, the terminal gets the reason).

`tasks-hub areas propose` writes a *proposal* (`areas.proposed.json`, never
the active file). What the active file already decides is kept in the
proposal (a private area is not proposed as internal again); a new area is
proposed as `internal` unless `--private` names it, so read the proposal
before it becomes `areas.json`. `tasks-hub areas check` fails while an area
has no class. Both work for the vault the settings name as active; a proposal for a vault other than `main`
(or on a file of schema 2) is written as schema 2 and keeps the entries of the other vaults.

**As a server** (`TASKS_DESKTOP_SERVER`, `crates/tasks-hub/src/released.rs`) an area that is private or unclassified is
not marked but closes the whole vault (`areas_not_released`): the engine is not taken at the start or for a change of the
vault, and while a vault is read every answer of the engine is judged by the areas there are after it, and a write by those
before it. The routes ask too, so nothing the hub holds from before is answered, and `hello` says the problem. The engine
says which folders are areas; it is asked again when the root of the vault looks different (its entries, whether a folder
holds `ROADMAP` or `Backlog`, the files beside them). Areas that cannot be read close the vault as well, and so does a
list that is not whole and a folder with `ROADMAP` or `Backlog` that the engine does not take for an area (`_drafts`,
`TOOLS`, a link).
What outlives an area or lies beside the areas is not answered: the series of the figures and of the learning paths
(`_Telemetry/history`, rows of an area that left the vault) are read for the areas there are, by their names only (an
area group is not taken there), and a file a report links to is given only when it lies in an area. The history in Git
is read for the plans there are today. What a released file itself says about another area stays visible. An event stream
that is open stays open and gets nothing new; what a browser has loaded before stays there. The names of the areas are
in the log only.

**What happens on the machine of the hub** stands in one list, `crates/tasks-hub/src/server/local.rs`:

| Name | What |
|---|---|
| `programs` | open the file of a task, of a finding, of code, of a report, a link, the folder of the vault or of a repo; docmap-desktop, takt, the CI of commits, the hub of testing-desktop, the place of a file in a cloud folder |
| `sheets` | start a test in testing-desktop, run the test sheets of a task |
| `folders` | the folder dialog; a vault (`/api/vaults/add`, `/api/vaults/update`, `vault_create`), a repo, the folders for reading and the time export by their path; the folders of sync services and the files in them; the first start |
| `install` | autostart, keep running, the installation from the first start |
| `ai_desktop` | every job to ai-desktop and its answer |

On a hub that runs as a server the guard refuses each of these routes (`403 local_action_off`), after the session check, and
`hello` names none of them (`local_actions: []`), so the page does not draw their buttons. Three routes do more than one
thing and refuse the part: `ops` with an attachment from the clipboard or the screenshot folder, `calendars` with a file by
its path, `badge` with a job to ai-desktop. The engine and `git` (`vault_sync`, the state of the repos) run on a server as
on a PC. A test reads the routes of the router and is red for one that is neither in the list nor said to do nothing on the
machine.

Two consumers of these rules exist: a job handed to ai-desktop says whether its
areas may go to a model in the cloud (`private` of the job, `routes.rs` and
`path_questions.rs`), and the caches of the web variant and of the phone keep
`public` and `internal` only. Another panel does not exist yet; the rule is in
place and tested for it.

### In the web variant

The page that runs without a hub has no config folder, so it reads the `areas.json` at the root of the folder the
person chose (`ui/src/web/classes.ts`). It reads it the way `classes.rs` does, with the same two schemas and the same
refusals, and a page has one vault, which is `main` of the file: schema 1 is its classes, of schema 2 the entries
`main:<area>` and the `default` of `main` (the other vaults of a schema 2 file are checked and not used). The text is
parsed as strictly as serde_json parses it, because a browser's parser is not that strict and the difference would
release an area: a field twice in an entry (`{"class":"private","class":"public"}`), a schema written `1.0` or `1e0`, a
lone surrogate in an escape, a byte order mark, text that is not UTF-8 and a file over 256 KiB are all refusals.
`ui/web/classes-cases.mjs` holds the cases (files, and what `main` shows for each); `pnpm web:test` runs them against the
page's reader, and `crates/tasks-hub/tests/classes_cases.rs` runs the same list against `classes.rs` itself (it asks Node for
the cases, so there is one list), in the CI job that runs both. A case the hub answers differently, or a change of
`classes.rs` the page does not follow, fails there. The reader was also compared once with 64 000 mutated files, which the
two answered alike.

A file that cannot be used does not keep the page from starting (it is a tool for reading), but it releases nothing: every
area is unclassified, and so is every area while the folder cannot be read. What the classes decide there is the cache
(IndexedDB, `lib/cache.ts` unchanged: public and internal only, a reference to a task left out is cut) and the exports.
The cache holds the list of one folder only, named by the id the folders used before give it, and is read back only while
every area in it is still released. The same rule holds on the way in: a list that holds a task of an area that is not
released at that moment is not written (and the record of the older classes is cleared), whatever the page was told when
it built the list. When the file in the folder changes (the page reads the folder again on focus and every 30 seconds) the
classes are read again, the page asks for the areas again, and the record in IndexedDB follows; if the new classes cannot be
read, the record is cleared. A folder that is forgotten ("Forget" in the list of folders used before) takes its record with it.

The single file demands Trusted Types of the browser (`require-trusted-types-for 'script'`), as the hub's page does: no
string reaches a sink that takes markup or a script. Two policies exist, `svelte-trusted-html` (Svelte's templates) and
`tasks-web` (`ui/src/web/trusted-types.ts`), which accepts two things only: a blob URL it made itself, as the address of
the engine's worker, and the one constant markup of the sandbox frame the picture library reads default styles in.
`ui/e2e-web/trusted-types.spec.ts` opens the file and checks that a string is refused.

**The web page is weaker than the hub in one respect.** The hub keeps the file outside the vault because the vault is
synced and changed by pull requests; the page can only read the folder it was given, so a change to `areas.json` that
arrives with a pull releases an area for this browser's cache and exports. What that can reach is the browser's own storage
for this page and the files the person asks to save; nothing leaves the machine by itself (`connect-src` names `https://api.github.com` alone,
and nothing of a vault is ever sent there: "A vault from GitHub in the web variant"). Review a
change to `areas.json` as you review code.

**Chrome gives every page opened from disk the same origin (`file://`).** Measured with two different local HTML files in
one Chrome: the second reads the `localStorage` and the IndexedDB databases of the first. So another HTML file opened
from disk in that browser (one downloaded, say) can read what this page keeps there: its choices (the filter, order,
view and named lists per vault, under the id of the folder, since the menu switches vaults), the list cache (public
and internal areas only, which is why the classes matter), and the handles of the folders used before (`tasks-web`
database), whose permission is the origin's. A switch of vaults hands the next page only the id of the folder, in the
tab's `sessionStorage`. This is a property of `file://`, not something the page can change; open no
HTML file of unknown origin in the browser profile that runs the page, or serve the page from a place of its own.

**Requests of another page from disk (`ui/src/web/handoff.ts`).** The same origin lets casedesk-web (the casedesk page,
also opened from disk) reach this page through a `BroadcastChannel` (`tasks-web.handoff`, messages `tasks-handoff/1`):
it hands in a follow-up task of a case, a line that names a file of the case in a task or a checklist entry, a new entry,
and asks which open tasks carry the tag of its case. A message says nothing about who sent it (every page from disk can
post on the channel), so the page takes only a fixed set and checks it field by field (`judge`): the operations `new`
(kind `task`, fields `tags` and `actor` only), `append_note`, `entry_add`, `entry_set` (the text only) and a
reminder after `new`; the reads `case_tasks` (by a case tag, only id, title, status, area, version and tags of the
matching open tasks), `task` (one task by its id with its text, refused unless it carries a case tag), `checklists`
and the open entries of one `checklist`. Anything else is refused with its reason.
Nothing is read before the person allowed reading once in this page (until it is closed); nothing is written before the
person said yes to that very change, shown in words with the text it writes. A vault opened read-only refuses every change.
The change goes through the hub's `ops` like the page's own, with its locks and its check of the version read.
The work time of casedesk comes as `time_import` of a `time-blocks/1` document into an area (`judgeBlocks`): only the
fields the engine knows (no `sum`, so another page cannot mark an entry as changed by hand), a source, a key per entry
and none twice, at most 2000 entries over at most 62 days and 240 KB. Before the question the page looks at the folder
again and asks the engine for a dry run; the question shows every entry (with its note, when one is sent) and the dry
run: what would be added, replaced and removed, and which entries stay because they were changed here by hand. A
document that would change nothing is answered without a question. The area has to be one of the vault (the engine
makes none): one it does not have is answered with the code `unknown_area` and words that say how to make it.

**Suppliers of calendar entries (`ui/src/web/suppliers.ts`).** The other way round, the calendar asks on the same
channel who supplies calendar entries, and only a page that answers gets a button (*Fetch calendar entries ...
(<name>)*); a page that answers later than 0.8 s is not shown. The messages, all with `schema: 'tasks-handoff/1'`:

1. The calendar asks: `{ from: 'tasks-web', to: '*', id, type: 'hello', want: 'time-entries' }`.
2. A supplier answers: `{ from: '<page>', to: 'tasks-web', id, type: 'here', supplies: 'time-entries', name, since,
   options: { modes: ['merged', 'exact'], away, breaks, notes } }` (`since` the first day it has, or null; `modes` and
   the three flags what it offers).
3. The calendar reads, after the person chose the days (one day, its week, or a span of at most 62 days), the fineness
   and what comes along (each off at first): `{ from: 'tasks-web', to: '<page>', id, type: 'read', what: 'time-entries',
   since, until, mode, away, breaks, notes }`.
4. The supplier asks its own person and answers `{ type: 'answer', ok: true, data: { doc } }` with a `time-blocks/1`
   document, or `{ ok: false, error: { code: 'refused' } }`.

An answer is taken only with an id the calendar asked with, and a read only from the page it was sent to. The document
is checked like the one of `time_import` above and, beyond that, holds only what was asked: no day outside the span, no
time away, no break and no note unless asked. It goes to the engine as a dry run first, shown in the dialog, and is
written only after *Import*. These answers are never answered back (`judge` leaves `here` and `answer` alone). The page
opened read-only, and the hub's page (another origin), ask nothing.

### The history of the figures in the web variant

Of `_Telemetry/` the page takes exactly `history/<yyyy>-<mm>.jsonl` and `history/learn-<yyyy>-<mm>.jsonl` with a month
from 01 to 12 (`isSeriesPath` in `ui/src/web/vault-files.ts`), to read and to write: no other name, no folder below, no
`.md` there. A file is at most 1 MiB, all of them 8 MiB, and they do not count against the budget of the vault, so a
series can neither refuse the folder nor stop the writes of the tasks. A month that was not read is named in the history,
and `history_record` is refused before the engine is asked, because the engine would start that month anew. The
write-back holds the same line by itself: a file on disk the page did not read is a conflict, a month changed since it
was read too (rows of the hub, the command line or git are never overwritten), a month that would grow over the limits or
go is refused (`web/vault-files.test.mjs`, `web/write-back.test.mjs`, `web/vault-session.test.mjs`).

## The interface

The page and its files are embedded in the binary (`build.rs`) into a table
keyed by the name that is asked for (`index.html`, `assets/<plain name>`); a
request is answered from the table or is a `404`, so no path is built or
opened per request and no folder is searched for. Only `.html`, `.js`,
`.css`, `.json`, `.svg`, `.png`, `.ico` and `.woff2` are taken, each up to
4 MiB. `TASKS_HUB_UI_DIR` replaces the embedded files by a folder (a
development setting).

The page is sent with

```
default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:;
connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none';
form-action 'none'; require-trusted-types-for 'script';
trusted-types svelte-trusted-html
```

and `Cross-Origin-Opener-Policy: same-origin` and a `Permissions-Policy` that
turns off the device features and the reading of the clipboard; the page itself may write it
(`clipboard-write=(self)`, used by the "copy" entries of the export, in a view, a menu or the palette, and by *Copy text*, on a click). A copy as rich text puts HTML on the clipboard beside the Markdown: it is built from the tree of the Markdown reader (`appkit-ui/copy`; the text's own HTML stays text, every text is escaped, a link keeps only an http, https or mailto address) and never goes into the page. There is no `unsafe-inline` and
no `unsafe-eval`. A sink that takes a string as HTML or script
(`innerHTML`, `insertAdjacentHTML`, `document.write`, `script.src`) throws
unless Svelte's one policy made the value; the browser tests assert that.
The task text never reaches such a sink: the body of a task is read by
markdown-it (`html: false`) into a tree and drawn as elements, so a
sanitizer has nothing to miss. A link becomes a link only for `http:`,
`https:` and `mailto:` (an allow-list; markdown-it's own refusal is the
first wall), with `rel="noopener noreferrer nofollow"` and the host it goes
to written after it (the text of a link is the author's, the host is not);
an image is its description as text and is never requested. A block that
scrolls (a long code line, a wide table) can be reached with the keyboard.
The browser tests also fail on any message the page writes to the console.

In the browser the pairing code is taken out of the address bar before
anything else runs; the session token lives in `sessionStorage` of the tab,
so it ends with the tab and is not shared. The event stream is read with
`fetch` (an `EventSource` cannot send the header). Text of the vault (titles,
summaries, bodies, steps) is only ever put into the page as text, never as
HTML; invisible and direction-changing characters are shown as `⟦U+XXXX⟧`.

The client cache (IndexedDB) holds the list of tasks of areas that are
`public` or `internal` and nothing else (on a paired phone a hub of this machine shows every area as at least
`internal` unless the private ones are hidden from it, `phoneview.rs`, so its copy holds them too): a `private` area, an area with no
class and every id of such a task in the edges of the kept ones are left
out, as is a `ref` that names a path in such an area. With no class list
at all nothing is cached. The cache is shown first, also when the hub is
not there, but only in a tab that holds a session (for a tab paired just now
that is after its code was taken, and only when the hub names the vault the
list was saved of); it is never used as an answer to "not modified", because
it holds a part of the document.

Saved views are files of the vault (`<area>/ROADMAP/views/<slug>.md`, read with
`GET /api/tasks/views`, written only through `POST /api/tasks/ops` with
`view_save` and `view_delete`, both on the version read: the engine replaces or
deletes a view only with `if_match`, so a change made on another machine is not
taken away unseen); the browser keeps none of them. What it keeps of
them is one id, the view that was open last (`tasks-desktop.view-open@<vault>` in
`localStorage`, `<vault>` the name the hub has for the vault), and the choice of a view in the palette (its frecency) - both
only for an area that is `public` or `internal`, as the cache: the id names its
area. A view to try (opened from a context menu) lives in the page only and is
written nowhere until it is saved.

The tabs a person pins (`tasks-desktop.tabs@<vault>`) keep the id and the title of
a task, a plan or a document under the same rule: only for an area that is `public`
or `internal`. One of another area stays in the page until it closes
(`ui/src/lib/areaPins.svelte.ts`).

A file from the page goes through `POST /api/tasks/upload?id=<area>/<slug>` (a
button and a drop on the detail): the body is the file as it is, of at most 2 GiB (`upload_max_mb` of `config.json`, read when the hub starts, 1 to 1048576)
and of a type on the allow-list of its kind (*Uploads*, below). It is one of the routes an app names to the guard (`with_upload_path`), so
the limit of a request, `application/json` and the time limit of a request do not
hold for it (the route has its own limits); a session and the origin are asked as everywhere. The hub streams
the body to a file under a name of its own, in `uploads` below its configuration
folder, asks the disk for the room up front when the size is known, and ends a
transfer that sends nothing for 60 seconds. The engine takes that file
(`from: upload`, with `upload_dir`, a field the door of `ops` refuses from a
page), copies it below the folder of the task, and the hub removes its copy,
whatever the engine said; what a killed hub left there goes after a day at the
next start. The name the page sends is refused when it has a control character or a `..` part, and else cleaned to letters, digits and `_ . -`,
and it names no folder. `kind=video|image|screenshot|audio` asks for the folder of that
kind below `assets/` of the task (`assets/videos/`, `assets/images/`,
`assets/screenshots/`, `assets/audio/`): the hub passes one of these four words to the engine
and refuses any other (`400 bad_query`), so the page chooses among four
folders the engine has and never names one. The hub serves no asset, so a file with an active type
(HTML, SVG) is never shown in the origin of the page.

A screenshot is attached with `attach` through `POST /api/tasks/ops` (a button
in the detail, a box in the new-task form): the engine takes the image on the
clipboard of the machine the hub runs on, else the newest image younger than
`attach.max_age_s` (300 s) in the screenshot folders, and writes it below the
folder of the task. The screenshot folders are only those `attach_dirs` of the
hub's `config.json` names (at most 8 absolute paths); the hub hands them to the
engine with the request (`attach_dirs` of `tasks-ops/1`), because it runs the
engine without the person's Neovim configuration and the engine would else look
into the folders of the system (`~/Pictures`, on macOS the Desktop). Without
`attach_dirs` the hub refuses `from: latest` itself (`attach_no_folders`, the
engine is not asked): only the clipboard is read. The hub reads `attach_dirs`
when it starts: a folder taken out of the file is read until the hub starts
again. A failed `latest` names no folder and no file to the page (the paths hold
the user name). The page asks for the newest
image only when the engine said the clipboard holds none, and the message says
which of the two was taken. One request holds at most one `attach` (the door
refuses more): each reads the clipboard, which takes seconds on Windows.
The request names no path and no file, only `from` (`clipboard` or `latest`); the door refuses `attach_dirs` from a
page;
the answer holds the path below the task and the Markdown link, never the
image, and the page reads neither the clipboard of the browser nor the file.
A paired page can make the hub's clipboard a file of the vault this way: it
needs a session and counts against the limit of the writes, like any write. The
hub does not check the data class of the area for it (no write does; the
classes say what may leave the hub, and an asset is not sent anywhere by the
hub), so an image can land in an area that is `public` or `internal` and from
there in a pushed vault. There is no way back (the engine gives no inverse):
the file is removed by hand.

The folder of the interface is looked for in three places only (the
setting, `ui/` next to the binary, the repository the binary was built
in), because its scripts run where the session is. A file over 4 MiB or
a build without `index.html` is an error and shows the placeholder.

The page breaks soft: a task that cannot be drawn shows an error panel,
not a white page. A stream that is silent for 45 seconds (three
heartbeats) is cut and read again. Single-key shortcuts can be turned off
in the page (WCAG 2.1.4).

## Writing (`POST /api/tasks/ops`)

The page may change tasks; the engine stays the only writer and the only
holder of the rules. The route:

* needs the session, an `Origin` the hub knows, `application/json` and
  passes a rate limit of mutations like every other POST, in the guard before
  the credential: every POST to this route counts against a coarse limit of
  its own (300 in 10 s, the plan wizard asks once per key); only the body
  tells a write from a dry run, so the writes are counted a second time,
  strictly (the limit of all mutations), once the handler has read it. A dry
  run costs the writes nothing; a request that is none counts as a write;
* checks the **form** before an engine process is asked: a JSON object with
  `ops` (1 to 100 entries, each with a known `op`), at most the fields
  `schema`, `client_op_id`, `dry_run`, `ops`, a plain `client_op_id`. What
  is plainly not a request is `400 bad_request` and never reaches the engine;
  the rules of the tasks (keys, values, relations, limits, control characters,
  links) are the engine's and its refusals come back as they are;
* does not stop at a part that failed: the answer is the engine's
  `tasks.result`, one entry per operation, never "ok" for a part;
* starts a scan when something changed, without waiting for it: the snapshot
  held is old from then on, so the next read waits for that scan and is the new
  state, and the open streams hear of it; a write that ended without an answer
  is `502 outcome_unknown` and also starts a scan. The page sends at most 50
  moves to another area in one request (`MOVE_MAX` in `ui/src/lib/bulk.ts`):
  a move rewrites several files. Measured 2026-10-18 with
  `tools/measure-bulk-move.lua` (650 open tasks, each moved task named by
  three others, a cold vault): 10 moves 7.9 s, 50 moves 9.5 s, 100 moves
  12.0 s of the 30 s the hub gives one engine call, that is about 7.5 s for
  reading the vault and 45 ms for a move. The limit is the page's own; the
  hub lets 100 operations through. More marked tasks go out as several requests
  one after the other (`packetsOf`); the page stops at the first that fails;
* finishes only with the token of `GET /api/tasks/done_preview` for the version
  of the file that was shown (the engine checks it under the file lock);
* counts as a use of the interface (`usage`), like a rescan.

A change is made with the `etag` the page has (`if_match`): a task that
changed meanwhile is a `conflict`, nothing is overwritten, and the page reads
again. The undo of the page is the `inverse` operation the engine returns.

## The run of test sheets (`GET` and `POST /api/tasks/sheet_run`)

A session names one task (`{ "id" }`, a plain id and nothing else). The hub starts the engine's `sheet-run <id>` for the
vault that is read, one run at a time. Which sheets run, where they lie and whether they may run is decided behind that
command (testing.nvim: its trust gate and the workstation). The page gets the exit code and the last 40 lines of the output.

The run is a child of the hub (`appkit_core::child`, see `docs/PROCESSES.md` of appkit): Neovim under its own name, no console
window, no shell, named in the log of the hub (`child started by tasks-hub sheet run`, written for the first run; a run
that had to be ended is always written). It ends with the hub, together with every process the sheets started (on Linux
and macOS within the limits that document names for a hub that is killed). The engine ends the sheets itself after 30
minutes and says what they wrote; a run that still takes longer than 35 minutes or writes more than 16 MiB to one of its
streams is ended by the hub the same way, and the page is told which of the two it was.

The run keeps the environment of the hub (a plugin's tests need `PATH`, the tool chains, `TESTING_*` and
`NVIM_MACHINE_ROLE`, without which the workstation guard of testing.nvim would not know where it runs), except the
engine's own variables: every `TASKS_*` the hub was started with (`TASKS_VAULT`, `TASKS_MARKER_DOCS`, ...) is taken
out, and the vault, `LIB_NVIM_DIR` and the extra areas are set from the settings. A sheet's test never reads the real
vault or the marker documents of this machine through them, as the hub's own engine process never gets them.

## The check over all vaults (`GET` and `POST /api/tasks/check_all`)

A session starts one job: each vault of the settings in turn gets an engine of its own for its `check`, and the vault
that is read does not change. The page names no vault and no path. It gets the numbers and at most 50 findings of each
vault, in the engine's words; a vault that cannot be read is told in a sentence, its reason goes to the console of the hub.

## The start at login (`GET` and `POST /api/tasks/autostart`)

A session reads whether the hub starts at login and switches it (`{ "on": bool }`, nothing else). The page names no
program or path: the entry is the one of `tasks-hub autostart`, for the installed copy, also when another copy runs (without an installed copy the switch says so and registers nothing). Nothing registers it by itself:
not `install` without `--autostart`, not an update; one that is there stays until the person takes it away.

## The order to stay (`GET` and `POST /api/tasks/keep_running`)

A session of the PC reads and switches whether a hub in the background stays without a page (`{ "on": bool }`, nothing
else). The answer is what the settings say afterwards. It is the one key `keep_running` of `config.json`: the file is
read again right before the change, so what a person wrote into it meanwhile stays, and a file that cannot be read stops
the change (nothing is written over it). Off takes the key out. A paired phone does not reach the route (it is not one of
the device routes). The order only keeps a hub running; it starts nothing and registers nothing with the system.

## Reading places (`GET` and `POST /api/tasks/reading`, `POST /api/tasks/open_link`)

A session of the PC lets the hub open a PDF beside the vault in the viewer of the machine. The request never names a file:
it names the learning path or task, the point, the number of the link in the point's label and the `etag` of the file the
page shows (another state: `409 link_changed`). The hub reads the label out of the engine's document and appkit
(`appkit_hub::document`) opens the target only when, after `..` and links are resolved, it is a file named `.pdf` on a
drive of this machine below one of the folders of the settings (`reading.folders`). No folder is entered by default, and
then nothing opens (`409 no_reading_folder`); a network share, a device name and a stream of a file are refused before the
disk is asked. The refusal names no path. The viewer is one of two words, never a program of the request: the system's, or
SumatraPDF from the folders it installs itself into, which gets the page and the file as arguments of their own, no shell.

`POST /api/tasks/reading` `{ "folders": [...], "viewer" }` keeps at most 16 folders; a new one must be there on this
machine. A session can therefore enter any local folder: what that gives is that a PDF there can be shown on the screen of
the PC, never its content to the page. A paired phone reaches none of the routes (`not_for_devices`). Tests:
`open_file::a_link_of_a_learning_point_opens_its_pdf_below_an_entered_folder`, `reading::tests`.

## Cloud folders (`GET` and `POST /api/tasks/cloud`, `GET /api/tasks/cloud_refs`, `POST /api/tasks/cloud_list`, `cloud_open`, `cloud_copy`)

The folders OneDrive, Dropbox and others keep on this PC. No service is asked, there is no token and no connection: the hub
looks at the folder the program of the service keeps in step. Where it is stays in the settings of this device (`cloud` of
`config.json`), never in the vault; the vault holds `<service>:<path>` (`cloud_refs`), written and checked by the engine.

A session of the PC names a service and a path below its folder, never a path of the machine: each name is checked (no
`..`, no separator, colon or control character, no device name), and no symbolic link or junction below the folder is
followed. It can list these folders and read a file in them up to the limit of a copy (5 MB, at most 200). That is more than
the page can read otherwise, so a request cannot make another folder a "service": a folder is entered only through the
folder dialog of the system, which the person answers. A copy goes into the vault as an upload, with the checks of its name
and content. A file whose content is only online (its attributes say so) is listed and never read, since that would
download it. `cloud_open` shows the folder of a file a task names in the file manager; no route opens a file.

A paired phone reaches none of the routes (`not_for_devices`), and `cloud_refs` is not among the fields of a task it gets.
Tests: `open_file::a_file_of_a_sync_service_is_listed_resolved_shown_and_copied`,
`open_file::the_folder_of_a_service_comes_from_the_folder_dialog`, `cloud::tests`, `device_cut::tests`.

## The update of the Android app

The shell of tasks mobile reads the pre-release `android-dev` of this repository, never through the hub: its address is a
constant, redirects are followed to the download hosts of GitHub only, and no id goes along. A package goes to the
installer of Android only after a tap, and only when Android reads the same application id, the same signing key and the
announced, higher version code from the file; that is checked when it is loaded and again before it is installed. The page
names no address, file or version, it only says which step is next. Looking by itself is off at first. The app asks for
`REQUEST_INSTALL_PACKAGES`; the person allows it once in the settings of Android, which asks again before every install.
Tests: `mobile/src/update.rs`, and in `mobile/src/lib.rs` that the manifest asks for nothing else.

## The mirror for phones (`tasks-hub phone mirror`)

A command of this PC, no route: it pushes what a phone is given to the repository of `mirror` in `config.json`. Only the
areas of the class `public` or `internal` go in; `crate::mirror` looks at the finished document once more and sends nothing
when it names another one. It refuses a repository that is not empty and no mirror (the vault itself, a project), an address
with a login in it, one that would start a program (`ext::`), and a vault of the work. Git runs without the hooks and
without a question for a password; its login comes from the credential helper of the person.

The branch is only ever moved from the commit that was looked at (`--force-with-lease`), so a wish a phone put there
meanwhile is never lost. When an area is closed, the branch begins anew without its history. Whoever holds the token of a
phone can still write to the whole repository: change what the phones show until the next run, or delete wishes. The vault is
out of reach, and a wish counts only with the signature of a paired device. The server may keep commits that no branch names
for a while: after closing an area that was open by mistake, delete the repository there and make a new one.
Tests: `mirror::tests`, `cli::phone_mirror_writes_the_released_areas_only`.

## takt (`/api/tasks/takt`)

PC only. A film below `assets/`, checked as the player checks it, goes to takt without a shell.

## The state of the engine and its new start (`GET` and `POST /api/tasks/control`)

A session of the PC reads whether the engine answers and the code of its problem (`{ "engine": { "ready", "problem" },
"actions" }`; no path, no note of the terminal). `POST` takes exactly `{ "action": "restart_engine" }`: one fixed
action, no name of a program, a vault or a variable, any other body is `400 bad_action`. It starts the engine of the
vault that is read anew with the settings as the hub holds them, one change at a time (the same lock as choosing a
vault), and writes nothing. The old engine answers until the new one is there; one that does not start is
`409 restart_refused`, and the old one stays. A hub without the settings (`engine_vars`) offers no action (`actions: []`,
`POST` is `404`). A paired phone does not reach the route (it is not one of the device routes;
`a_phone_reaches_the_routes_of_the_phone_page_and_nothing_else`). Tests: `vaults::the_engine_is_started_anew_by_the_one_action_of_control_and_a_refusal_keeps_the_old_one`.

## The CI state of commits (`POST /api/tasks/commits_ci`)

A session names 1 to 20 commits, each `<repo>@<sha>` (a plain name of letters, digits, `_`, `.`, `-` that does not begin
with `-`, and 7 to 40 hex digits); anything else is a `400` and starts nothing. The hub finds testing-desktop as the
family does (the manifest of its installer), reads its `help` once (10 s, 64 KiB) and, if that names `--commits`, starts
`open --commits <list>` with the list as one argument, without a shell. The answer names no path: `404 testing_absent`,
`409 testing_old` or `502 testing_failed`. The hub reads no run and writes nothing. A paired phone does not reach the
route.

## A machine in testing-desktop (`POST /api/tasks/testing_machine`)

A session names one machine (`{ "name" }`: letters, digits, `_`, `.`, `-`, at most 80, beginning with a letter or a
digit; `this` is the machine of the hub); anything else is a `400` and starts nothing. The hub starts testing-desktop with
`open --machine <name>` under the same rules as the commits above, with the same refusals. A paired phone does not reach
the route.

## ai-desktop on this machine (`GET /api/tasks/ai_desktop`)

A session reads whether ai-desktop is installed and running (`{ "installed": bool, "running": bool, "port": number |
null }`, nothing else): the loopback port only while it runs (its `hub.json` tells it to any program, and the page
links the dashboard of an agent's job there), no path, no secret of the other app. The hub asks no other hub for it; it reads the files the discovery of
the family in appkit reads (the manifest of the installer, the `hub.json` of a running ai-desktop) and starts nothing. A paired phone does not reach the route (it is not one
of the device routes), and nothing can be changed through it.

## Handing a task to an agent (`POST /api/tasks/agent`)

A session of the PC sends `{ "id", "mode", "kind" }` and nothing else (`mode` `prefill` or `run`, `kind` one of the
kinds of ai-desktop; a review only of a finished task, a decision only of a task that waits for one, `409` otherwise).
The page names the task, never a file: the engine says which file it is, the hub checks that it lies in the vault and
reads at most 256 KiB of it. The hub then talks to ai-desktop as `:Tasks agent` of tasks.nvim does (`docs/JOBS.md` of
ai-desktop): the `hub.json` of a live ai-desktop gives the port, `GET /health` must answer as ai-desktop with the
instance of that file (so the secret never goes to another program that took the port), and only then the
`control.secret` beside it is read anew and sent as `Authorization: Bearer` with `POST /jobs`, without an `Origin`.
The secret and the path of ai-desktop never reach the page; the answer is the job id, its status, whether ai-desktop
treats it as private and its loopback port (which its `hub.json` tells any program anyway), or a refusal in one line.
The page uses the port only when the person ticked "open the dashboard afterwards": the tab it opened at the click
(without an `opener`) goes to `http://127.0.0.1:<port>/#job=<id>`, the dashboard's own page. An area that is private or not classified goes with
`private: true`: ai-desktop then sends it to a local model only or asks the person in its dashboard. A paired phone
does not reach the route (it is not one of the device routes); it counts against the limit of mutations like every
`POST` of a session.

### Files of repositories (`POST /api/tasks/agent_files`, `agent_code`, `agent_code_result`, `agent_code_drop`)

A task may name files of code repositories (`refs`, `code-ref` blocks). The person can hand some of them over with the
task. The rule here is stricter than the one above: **text of a repository goes to a model on this machine or nowhere**,
whatever the class of the area. The hub asks nobody for a yes and has no route that gives one for such a job.

- **Which file.** `agent_files { "id" }` answers what the task names, looked up in the repository of its area or in the
  one the ref names, both direct folders of `REPOS_DIR` with a `.git`; the vault of the hub is none. The page can only
  choose from that list: `agent_code` finds, checks and reads every file anew, and stops with nothing sent when one
  is not (any more) what `agent_files` said (`sha256`). At most 12 files are offered; nothing is ticked by itself.
- **What is refused** (`repo_text.rs`, the page says the reason, never the content): a path that is not plainly relative;
  everything of a repository of the work (`tricentis` in the name of its folder, of the folder a link leads to, of the
  repository a worktree belongs to, or in the address of a remote), for a local model too, and nothing at all when the
  vault of the hub is one (the text of the task goes along with the files); a link that leads out of the repository (links are followed first, and the name
  behind them is judged as well); a name of the deny list (`.env*`, `*.env`, `.npmrc`, `.netrc`, `.git-credentials` and other
  logins, private keys, certificates and key stores, `*.tfstate`, `*.tfvars`, `*.log`, `*.har`, databases, data files with `secret`, `credential`, `password` or
  `token` in the name, everything in `.git`, `.ssh`, `.gnupg`, `.aws`, `.azure`, `.gcloud`, `.kube`, `.docker`, `secrets`,
  `node_modules`); a file git does not track (so nothing that is ignored); more than 128 KiB; no plain UTF-8, or a control or
  invisible character; and text that looks like a secret (private keys, tokens of known services, a JSON web token, a
  login in an address, a quoted password). That last check is a help and no proof: a secret in a form it does not know
  passes. The rule of the local model is what holds then.
- **Which model.** The hub reads `GET /models` of ai-desktop and takes only an entry of the category `local`; a cloud model
  or one the person added by hand is refused before anything is sent. The job names that model and goes with `private:
  true`, so ai-desktop checks again where the model runs. If it does not run the job at once (`needs_confirmation`,
  or two others run), the hub deletes the job and says why.
- **What comes back.** The files are text of others and may try to instruct the model. A local model of ai-desktop
  answers once and has no tools. The hub gives its answer without control and invisible characters (at most 64 KiB); the
  page shows it as plain text and offers no way to take it over. With the answer, a failure or a closed window the job
  is deleted in ai-desktop, so that the text of the files does not stay there; when that fails, the page says so. The
  routes read and delete only jobs this hub sent this way since it started.

A paired phone does not reach these routes.

## The answer of a review or a prepared decision (`POST /api/tasks/agent_result`)

A review (`review-done`) is of a finished task: `POST /api/tasks/agent` asks the engine for it with `finished`, and the
engine names its file in the Backlog of its area (the hub checks that it lies in the vault, as above). The job runs at
once. `POST /api/tasks/agent_result { "job", "id", "kind" }` (`kind` `review-done` or `prepare-decision`, nothing
else) reads where it stands (`GET /jobs/<id>` of ai-desktop, no secret; a job holds its text and the output of its run,
so the hub reads it with the kit's client raised to 2 MiB and 10 s, not its default 64 KiB): while it runs only `status`, `error`, `note`
and `private` pass; once it is done, the hub gives the end of ai-desktop's answer (at most 64 KiB, cut at a character:
the block is the last thing in it) to the engine (`agent_answer`), which takes it apart by its rules and refuses an
answer that breaks one. Only the engine's `sections`, `follow_up` and `questions_added` reach the page, never the
model's whole answer. A needed yes for a private area goes through `draft_confirm` below. Nothing is written by these
routes: the page writes the sections with `ops` (`set_section`) only after the person's *Adopt*, and the follow-up task
with `new` only after its own click. A paired phone does not reach the route.

### The summary of a hand-over (`kind: handoff`)

`agent_result` takes the kind `handoff` as well, for the job the page started with `POST /api/tasks/agent`. The engine
is not asked: ai-desktop gives the finished job a `summary` (`handoff-summary/1`, `docs/JOBS.md` of ai-desktop) that it
cleaned and checked itself. The hub does not rely on that, since the text came out of an agent's run: it passes the
summary only when the schema, the job id (it must be the job asked for), the date (`YYYY-MM-DD`), the size (at most
4096 bytes), the characters (no control character but the line break and the tab) and the four headings (`## Getan`,
`## Commits`, `## Prüfungen`, `## Offen`, in order) are right; otherwise the page gets `summary_error` with the reason
(cleaned of control characters, at most 200 characters). Only `status`, `summary` or `summary_error` pass, never the
`output` of the run. The page checks the job, the date and the size once more, shows the text as Markdown blocks (never
HTML) and writes it only after *Adopt*, as the section `## Agent-Verlauf (Job <id>, <date>)` with `set_section` (the
`## ` headings inside become `### `, the engine takes none inside a section).

## An intent of another app (`POST /api/tasks/intent`)

`tasks-desktop open --intent` and `open --task <area/slug>` (another app of the family starts them) open the page in
the browser at this dialog or at a task: the pairing link of `open` with `&intent=1` or `&task=<id>` after the code
(`place.rs`; an id is two plain names, and the hub opens no link that reads back differently). The link names a form
or a view and carries no intent; nothing is written by it.

"Paste an intent" (menu *Work*, the palette) takes what another app hands over: a document `wkd-intent/1` (appkit
`schemas/wkd-intent/1`) that says "make a task from this finding" (`tasks.new`) or "show this task" (`tasks.show`).
It comes as text the person pastes into a field (Ctrl+V; the page never reads the clipboard by itself, its
`Permissions-Policy` says `clipboard-read=()`) or as a file they choose, and it is **untrusted input** wherever it came
from:

- The page looks at the size (more than 64 KiB of UTF-8 bytes is refused, measured before anything is parsed; a file
  larger than that is not read) and that it is one JSON object. A text that fails either never leaves the page.
- `POST /api/tasks/intent` takes `{ "text" }` and nothing beside it: the text as it was pasted, not an object the page
  made of it, and no `yes`. The hub measures it again before it parses it (`intent_too_large`, `bad_intent`), then
  asks the engine (`intent`), which holds it to the rules of the schema: the version, an action tasks offers (an
  action of another app is refused), a mode it takes, `class` `public` or `internal` only, no absolute path and no way
  out of the repository in `finding.where.file`, `finding.repro` or `target.id`, the lengths, no control characters, a
  run URL on `https://github.com/` only. Every problem is in the message (`400 invalid_argument`).
- The hub never says yes for the person: the engine answers what it *would* do (`would_create`; `exists` with the
  task that holds the ref `testing-finding:<fp>` already; `shown` or `not_found`), and nothing is written by the
  route. The page then opens its own new-task form, filled in from the finding and as editable as typed values; the
  task is made through `ops` by *Create*, with the limits of that door. `target.id` is looked up, never opened as a
  path.

A paired phone does not reach the route. The web variant asks the engine in the page the same way (the same checks in
`ui/src/web/hub.ts`). Not built: a route for another *program* on this machine (`POST /intent` of the concept): the
guard of appkit knows only its own routes outside a session, so that needs a door in the kit first
(`appkit/tuer-fuer-absichten-anderer-programme-post-intent` in the tasks-vault).

## The dashboard of ai-desktop signed in (`POST /api/tasks/agent_ticket`)

The dashboard of ai-desktop signs in with a one-time ticket in the fragment of its address (`/#job=<id>&ticket=<hex>`).
The page cannot ask ai-desktop for one (the control secret never leaves the hub), so it sends `POST /api/tasks/agent_ticket`
(signed in, no body) just before it opens the dashboard; the hub asks ai-desktop `POST /session/ticket` the way of
`/api/tasks/agent` above (`hub.json`, `/health` with its instance, the secret read anew) and answers `{ "ticket": "<hex>" }`,
or `{ "ticket": null }` whenever ai-desktop gives none (older than its login, not running, a refusal: the page then opens the address as it was, and no error status shows in its console). Only hex of up
to 128 characters passes, since it goes into an address. The ticket is valid once and for a short time (ai-desktop says
120 s) and is fetched at the click, not kept: the hub does not log it and puts it into no error text, the page keeps it
only in the fragment (never sent to a server). Where the shell hands an address to the system browser as an argument
(Linux, macOS: other accounts can read a command line) it drops the ticket from the fragment first (`nav.rs`); the
dashboard then says "not signed in" and names the link of its console.

## Suggesting the fields of a new task (`POST /api/tasks/draft`, `draft_job`, `draft_confirm`, `draft_drop`)

"Suggest fields" of the new-task form sends `{ "text" }` and nothing else: the free text (up to 64 KiB; ai-desktop
refuses a control character but line breaks and tabs). The values of the vault a draft may use (`areas`, `kinds`,
`tags`, `categories`, `plans`) are not the page's to name: the hub asks the engine for them (its `areas`, the ranges of
its `hello`, the tags and plans of the snapshot), keeps the names of `[A-Za-z0-9._/-]`, each once, at most 1000 a list,
and refuses with `502` when no area or no kind is left; a request that carries a list of its own is a `400`. The hub
sends text and values as a job of the kind `draft-task` the way of `/api/tasks/agent` above (`hub.json`, `/health` with its instance, the
secret read anew), with an empty area and always `private: true`: the area is not chosen yet, so the strictest class
holds, and ai-desktop runs it at once only on a local model. Otherwise the job waits (`needs_confirmation`); the form
asks the person, and only a yes sends `POST /api/tasks/draft_confirm { "job" }`, on which the hub runs it with the
secret (`POST /jobs/<id>/run` with `confirm_private`). A no, or closing the form while it asks, sends
`POST /api/tasks/draft_drop { "job" }`: the hub puts the waiting job away with the secret (`DELETE /jobs/<id>`; a job
ai-desktop does not know any more counts as put away), so that the free text does not stay in the dashboard of
ai-desktop. Nothing was sent to a model either way. `POST /api/tasks/draft_job { "job" }` reads where it stands
(`GET /jobs/<id>` of ai-desktop, no secret) and passes on only `status`, `draft`, `draft_error`, `error`, `note` and
`private`: not the text it was given and not the model's whole answer. A job id is the 16 hex digits ai-desktop gives,
nothing else. The draft only fills the form; the page checks it once more against its own lists, and nothing is
written before *Create*. A paired phone does not reach these routes.

## Splitting a plan into tasks (`POST /api/tasks/split`, `split_job`, `split_confirm`, `split_drop`)

"Split into tasks" sends `{ "plan" }` and nothing else (`<area>/<slug>` of an open plan, `404` for another). The hub
builds the text itself: the plan file (`<area>/ROADMAP/plans/<slug>.md` or its folder form, checked to lie in the
vault, at most 128 KiB) and the list of the plan's tasks, open from the snapshot and finished from the engine's
`finished` (`- <id> (<status>, phase <phase>): <title>`, cut at the limit of ai-desktop and said so). It sends them as
a job of the kind `split-plan`, run at once, the way of `/api/tasks/agent` (the same checks before the secret goes
out); a private or unclassified area goes with `private: true`, and the page asks before `split_confirm { "job" }`
runs it with the secret; a no, or closing the dialog while it asks, sends `split_drop { "job" }`, which puts the waiting
job away as `draft_drop` does (`DELETE /jobs/<id>` with the secret; the plan does not stay in the dashboard of
ai-desktop; only a `split-plan` job of tasks-desktop that waits for a yes, a running one is refused with `409`). `split_job { "job" }` reads the job (`GET /jobs/<id>`, no secret) and passes on `status`,
`error`, `note`, `private` and, once it is done, only the last block between `<!-- split:begin -->` and
`<!-- split:end -->` of its answer (`block`, at most 64 KiB; else `block_error`): not the text sent, not the rest of the
answer. The drafts change nothing by themselves: the page creates only the ticked ones, through `/api/tasks/ops` like
every write (the engine checks each value), after the person's yes. A paired phone does not reach these routes.

## Questions for a learning path (`POST /api/tasks/questions_text`, `questions`, `questions_job`, `questions_confirm`, `questions_drop`)

The page names only the path. `questions_text { "path" }` answers the text a model would get, and sends it nowhere: title,
goal, the points with their numbers and the questions the path has, built by the hub from the document of the engine. The
notes, results, evidence, sources, tags, attachments and open questions of the path are not in it, and of a link only its
words. Beside it stand `private` and a `digest` of the text. `questions { "path", "digest" }` builds the text anew and
sends it as a job of the kind `path-questions` only when it is the one of `digest`, that is the one the person read; a
path changed since gives `409 text_changed`, and nothing goes out. The hub judges the class itself: the job goes with
`private: true` as soon as one area of the path (its folder, `area`, each of `areas`) is private or not classified. The
yes, the no and what of the answer reaches the page are those of a draft (`draft_confirm`, `draft_drop`, `draft_job`), for
jobs of this kind only.

A proposed question is foreign text. The page draws it as text and writes nothing by itself: the ticked ones go through
`/api/tasks/ops` (`path_questions`), where the engine makes one line of each that opens no heading, list, code block or
comment, so an answer cannot start a section of the path. A paired phone does not reach these routes.

## XP and rewards for a learning path (`POST /api/tasks/xp_text`, `xp`, `xp_job`, `xp_confirm`, `xp_drop`)

The same five steps and the same rules as for questions: the text is shown before it goes, only the text of `digest` is
sent, one private or unclassified area makes the job private, and only jobs of the kind `path-xp` are read, confirmed or
put away. The text differs in one thing: the notes of the points go out too, as how hard a point is stands there. They are
cut at 400 characters, without the part `**Ergebnis:**` (what the person wrote about their own work) and without the
addresses of links; XP, planned hours and the levels with their names and rewards stand beside them. Sources, evidence,
reasons, tags, attachments and the rest of the file stay here.

A reason or a reward is foreign text and drawn as text. The page takes a number of XP only when it is one the engine
writes, and only for a point or level of the path the text was made of; a value goes to the point with the same key, or to
the same place with the same words, else nowhere. The ticked values go through `/api/tasks/ops` in one operation
(`path_xp`), where the engine checks each and writes all or none. A paired phone does not reach these routes.

## A badge for a level of a learning path (`POST /api/tasks/badge`, `badge_job`, `badge_confirm`, `badge_picture`, `badge_drop`)

ai-desktop draws a badge from a few words of the person (a job of the kind `image`, run at once). Only those words go
out, with the id and the title of the path; nothing of its points, notes or levels. The hub sends every such job as
private, whatever the class of the path's areas: ai-desktop then draws with a local model or asks first, and a model
that is not on this machine gets the words only after the person's yes in this dialog (`badge_confirm`). Only jobs of the kind `image` that this hub sent are read, confirmed, taken or put away through these routes.

The picture is foreign content. The hub takes it from ai-desktop once (which then holds it no more) and does not trust
what the answer calls it: it keeps a picture only when the bytes are a PNG by their signature, or text whose root element
is `svg`, and no more than 8 MiB. `badge_job` tells the page the state, the format and the size, never where ai-desktop
keeps the file. `badge_picture` hands the bytes on as a download with `nosniff` and a policy that runs nothing
(`sandbox`); the page looks at the bytes again and shows the picture only as the source of an `<img>` from a `blob:`
address, which it gives back. An SVG in an `<img>` runs no script and loads nothing; the page never links to it, never
opens it in a tab and never puts its markup into the document.

Nothing is written by these routes. A picture the person takes is held by the page until they save the levels: only
then it goes through `/api/tasks/upload` with `kind=badge` (the engine's `attach`, capability `attach_badge`, which
takes a png, jpg, jpeg, webp or svg and puts it below `assets/badges/` of the path), and the levels follow through
`/api/tasks/ops`. A proposal that is rejected, drawn again or left in a form closed without saving leaves no file. The
button is there only when ai-desktop is found, the person shows the AI functions and the engine has the capability. A
paired phone does not reach these routes, and attaches no badge.

## Vaults (`/api/vaults`)

The hub reads one vault at a time. `config.json` may hold more (`vaults`: a name and an absolute folder each, at most 16)
and the one that is read (`active`, `main` for the folder of `vault`). The routes need a session like the other data
routes and count against the same limit of mutations:

* `GET /api/vaults` lists the names and the last part of each folder, never a whole path.
* `POST /api/vaults/add` `{ name, path, confirm: true }` remembers a folder. The page asks the person first and says so in
  the request (`confirm`); without it the hub refuses. The name is 1 to 40 letters, digits, dot, dash or underscore; the
  folder must be absolute and exist, and must not be a network share (`//host/share`, or two backslashes and a host:
  looking at one makes Windows sign in to that host; a drive letter or a mount is fine). Windows reads `/` and the
  backslash alike, so the separators are made one before the start is looked at (`/\host\share` and `\/host/share` are
  shares too), and device, verbatim and NT forms (`\\.\`, `\\?\`, `\??\`) are refused with them. Nothing is read from it yet.
  The settings file is read again before every change, so what a person edited by hand meanwhile is not written over,
  and a file that cannot be read stops the change.
* `POST /api/vaults/update` `{ name, path, confirm: true }` gives a vault that is remembered another folder (it moved;
  "Change folder" of the dialog Vaults). The folder is checked as for `add` (absolute, there, no network share, not the
  folder of another vault or inside one), and the page asks the person first (`confirm`). For the vault that is read the
  engine is started for the new folder first: only one that answers is taken, then the settings are written and the
  hub reads from there (the open streams of the old folder end, the page loads again); one that does not work changes
  nothing. Tests: `vaults::moving_the_vault_that_is_read_reads_the_new_folder_and_ends_the_old_streams` (`hello` names
  what the engine of the new folder can) and `app::vault_tests::adding_checks_the_name_the_folder_and_writes_the_file_once`
  (a share is refused before anything looks at it).
* `POST /api/vaults/remove` `{ name }` forgets one (never its files); the vault that is read cannot go, also when the settings
  file was edited by hand to name another: the hub holds the vault it reads in memory, and an add or a remove does not move it.
* `POST /api/vaults/select` `{ name }` starts an engine for that vault. Only a vault that answers is taken: the old one
  stays when the new one does not work, and the settings are written (in one step, a temporary file and a rename) only after
  that. The snapshot, the search, the watcher and the open event streams of the old vault end with it; the page loads again.
  One change at a time, from the choice to the swap: two that overlap do not leave the hub reading one vault while the
  settings name the other.

The data classes (`areas.json`) are per vault and area name (schema 2, `<vault>:<area>`; schema 1 is the vault `main`): the
new vault brings its own, an area with no entry there is closed (or has the `default` of that vault), whatever the
old vault said of an area of the same name. What a page may do here is what a person at the keyboard of this machine
may do: a page that is paired could point the hub at any folder, so adding is a deliberate step with a confirmation, and an
error never holds a path (the terminal of whoever runs the hub gets the reason).

## Conflict copies (`/api/tasks/check_open`)

PC only. Opens a copy the last check named (`sync-conflict`) in the editor, nothing else.

## The check as a job (`POST` and `GET /api/tasks/check`)

The check reads every task file and, with `stale: refs`, asks git, which takes longer than a question; so it runs in the
hub as a job, and as a process of its own (ten times the usual time allowed), outside the place and the persistent host
of the other calls: a write, a task or a question does not wait behind it. It only reads; a file changed while it reads
is at worst a finding that is gone at the next look. The page judges each finding by the task it is about, against the
version of that task as it was when the check was made (the snapshot of the same `rev`): a finding of a task that changed
since is shown as possibly resolved and counts for nothing, one of a task that is gone is dropped, one about no listed
task (the index, the Backlog) stands with the time of the check. A check whose `rev` the page never held (the vault
changed while it ran) shows no finding. A finding that names another task as well (a stale reference) is judged by the task it is
about only: it stays when just the task it points to changes.
Once a person has started a check without `refs`, the hub runs it again by itself after the vault changed: 10 seconds
without a change first, at least 30 seconds after the last start (a person's too), at most one at a time, only while a
client holds an event stream, with the area the person asked for, never with `refs` (a check that was started with `refs` switches this off, since running it
again would take those findings out), never in a vault that is no longer read. Changes within the quiet time or the gap
are folded into the one check that follows, so a folder that changes all the time (a sync tool) costs one check per
30 seconds at most, and none for a hub nobody is looking at. The page finds such a check by asking now and then (every 15
seconds, twelve times after each change of the list).
A check whose job is given up (another vault is read, the hub stops) is stopped with its process: it runs in the future of the job,
not on a task of its own. `POST` takes `{ "stale": "refs", "area": "<area>" }` (both optional, anything else is refused at the door),
starts the job and answers at once; a start while a job runs answers that job and starts no second one. `GET` (no query)
answers the state: `idle`, `running`, `done` with the engine's `tasks.check` document, or `failed` with a code and one
short sentence. The sentence of a failure is the engine's own refusal or a fixed text: what a failed process wrote on its
error output (it holds paths) never reaches the page. The state belongs to the vault that is read: choosing another vault
drops it (a start that comes after is refused with `vault_changed`), and a job of the old vault is aborted before it sets
anything. What the engine writes to its error output is logged by the hub for whoever runs it and never sent to the page;
hidden characters (bidirectional, zero width) are taken out of the sentence that is. There is no cancel: closing the dialog only stops the
page from looking, and the job ends by itself (the engine is not killed in the middle of a read). A `POST` counts against
the limit of mutations like every `POST`. The findings are the engine's words and are shown as text only.

## The graph of a task (`GET /api/tasks/plan_for?id=&direction=`)

A read like `done_preview`: the id must be `<area>/<slug>` and the direction `needs` (the default) or `unlocks`; any other
query is refused at the door. The tasks it names, the edges between them and the walk of the graph are the engine's; the
page lists what it is given and reckons nothing. The answer holds at most 500 tasks, which the page draws in steps.

## The claims of other machines (`GET /api/tasks/claims_refresh`)

A read without parameters: any query is refused at the door, and the guard lets no paired phone here. The engine asks the
`origin` of the vault for the claims other machines pushed (`git fetch` of `refs/claims/*`), at most once a minute for a
clone however often the route is called, and only when the vault shares its claims (`claims.json`). It never pushes. The
answer says whether `origin` answered, when it last did and a digest of the claims; it holds no address and no text of git.
It runs as a process of its own beside the queue, so a slow network holds up no other question. When the digest is another
one than before, the hub reads the vault again.

## The machines (`GET /api/tasks/machines`)

A read like `activity`: at most `area`, `since` and `until`, anything else is refused at the door. The answer holds the
names of the machines and who works on which task, so a paired phone does not get it (`not_for_devices`). The parameter
`machine` of `finished` narrows to the tasks of some machines; a phone is refused it too (`bad_query`, as a parameter it
does not know), so that counting cannot stand in for the names, and the finished tasks a phone is given carry no
`worked_on`, `finished_on` or `checked_on`. The hub takes as a name only letters, digits, `_` and `-`, at most 63, and at
most 21 names in one question. The claim of an open task reaches a phone with its `host` as before.

## The plans compared (`GET /api/tasks/plan_compare`)

A read without parameters like `links`: any query is refused at the door. It reads the open tasks and the Backlogs of
the vault (the finished tasks of each plan and the day they were finished), as `finished` does, and returns figures only:
counts, days, weeks, the day of the last finish, the ids and titles of the open plans. The page asks for it only while the
comparison is shown, once per state of the vault, and reckons nothing of it.

## The release targets (`GET /api/tasks/release_state`)

A read without parameters like `plan_compare`. The engine looks up the `release:` of the plans and projects of the vault,
open and finished, and reads the tags of the repositories they name with `git for-each-ref` in the checkouts below
`REPOS_DIR` (a variable the engine gets already); a repository name is one plain part of a path, checked by the engine.
Nothing is written, no tag is made. The answer holds ids, titles, repository names and tags, no path. A paired phone does
not get it (`not_for_devices`).

## The estimate question (`POST /api/tasks/estimate`)

A read that is a POST, because its question (a list of ids and some assumed efforts and values) is too long for a query.
The body is one JSON object with `ids` (up to 1000 ids, each `<area>/<slug>`) and `assume` (up to 1000 entries, each with
an `id` and, if wanted, a short `effort` word and a whole `value`); anything else is refused at the door before an engine
process is asked. What the values may be is the engine's judgement, and its words come back as they are. Nothing is
written and nothing is scanned. The route needs a session and JSON like every route with a body, and has the coarse limit
of `ops` in the guard (300 in 10 s), not the strict one of the writes: choosing a cell in the matrix is a question, and
asking again must not use up what the writes may do. The sums are the engine's; the page never reckons one. A question that is
out when the next choice is made is abandoned (the page aborts it), and the draft holds the version of each file as it was when
the cell was chosen: Apply writes with that version, so a change made in Neovim meanwhile is a conflict and not overwritten.

## Opening a task in Neovim (`POST /api/tasks/open`)

The page sends `{ "id": "<area>/<slug>" }` and nothing else (a second field is refused). The hub asks the engine which file
the task is in, accepts only a plain relative name (no `..`, no drive, not absolute), and only a regular file that, with
links resolved, lies inside the vault (a link planted in the vault does not lead out of it). Neovim is started with that one
file as an argument and no shell: a new console window on Windows, the first terminal program found on Linux (`x-terminal-emulator`,
`gnome-terminal`, `konsole`, `xfce4-terminal`, `alacritty`, `kitty`, `xterm`). Where no way is known (macOS) the answer says so.
On Windows the path given to Neovim has the `\\?\` prefix of `canonicalize` taken off, except where the plain form would not
do: a path of 260 UTF-16 units or more, and a name Windows reads differently without the prefix (a device name such as
`con.md` or `com1`, also with a superscript digit, a trailing dot or space). The answer holds no path. The route needs a session and counts against the limit of mutations like any POST. An area that is
private is opened too: it is the person at this machine who asks, and showing it here is not a use that leaves the hub.
`TASKS_DESKTOP_EDITOR_LOG` (a file) makes the hub write the file instead of starting anything; the browser tests use it.

## The example vault of the first start (`POST /api/tasks/setup_example`)

While the hub has no vault it can use, the page of the first start offers *Open the example vault*. `GET
/api/tasks/setup` says what that would copy (`example`: the names of its areas and the number of its files, no path;
`null` where the engine brings none), so the page can say it before the click. `POST /api/tasks/setup_example` takes
`{}` (any field is refused: the page names no folder), shows the folder dialog of the system on the machine of the hub,
and copies `examples/vault` of the engine (found the way the engine is: `TASKS_ENGINE_DIR`, the settings, the engine
the program carries) into the folder the person chose. The target is held to the rules of a new vault: an absolute
path without `..`, a parent that is there, nothing there yet or an empty folder; every file is made new (`create_new`),
so nothing is written over or merged into. The source is read only, and only when it is an example: it has the marker
file `tasks-vault.json`, holds plain files in plain folders (a link is not followed and makes it no example), at most
200 files of at most 1 MiB. The copy becomes the vault; the folder of the engine is never opened as one. A closed
dialog writes nothing. A hub that has a vault answers `409`, as the other steps of the first start do. The route needs
a session and counts as a mutation; a paired phone does not reach it.

## A vault from a repository of GitHub (`POST /api/tasks/github_account`, `github_sign_in`, `github_choose`, `github_job`, `github_stop`)

*GitHub …* stands beside the folder dialog, in the first start and in the dialog Vaults. Nothing is asked before the
click. The hub asks `gh` on its machine who is signed in and which repositories they can open, and clones with `git`;
both are appkit's (`appkit_hub::github`, its `SECURITY.md`, "A repository of GitHub"): the login stays with `gh`, no call
prints a token, and what `gh` and `git` say on stderr becomes one word. Test:
`github_vault::the_account_is_told_and_the_login_of_gh_never_is` (a `gh` that says a token where it should not; no answer
of the hub holds it, and `gh` is never asked for its login).

`github_sign_in` lets `gh` sign in after a click: `{ step: "start" }`, then `wait` or `stop` with the job. The hub starts
`gh auth login` for github.com with fixed arguments and tells the page one thing of what it says, the one-time code in the
form GitHub gives it; the page names the address `https://github.com/login/device` itself. The person types the code at
GitHub, in their own browser, and the login stays with `gh`. Stop, a page that no longer asks and 15 minutes end it. Test:
`github_vault::a_sign_in_tells_the_code_and_the_login_of_gh_never_is`.

`github_choose` takes `{ repo, step }`: an address on github.com and one of `choose`, `existing`, `clone`. The page names
no folder: a new clone goes into the folder the person chooses in the dialog of the system, beside what is there, and a
clone that is there is looked for in `REPOS_DIR` only. A clone is kept only when it is a vault (the marker file, or an
area with `ROADMAP/tasks`; no link is followed); one that is not leaves nothing behind. `github_job` tells the end: in the
first start the hub keeps the folder as its vault and names no path; a hub that has a vault changes nothing and gives the
path to the page, as `vault_pick` does, and the person adds it with `vaults/add`. A choice that is given up
(`github_stop`), or that nobody asks for during a minute, ends, and its clone goes.

The files of a repository can be somebody else's: they are read as those of any vault, and nothing in them is run. The five
routes need a session and count as mutations; a paired phone does not reach them, and a hub that runs as a server
offers none. `TASKS_DESKTOP_NO_GH` (any value) turns them off: they answer `no_gh`.

### A vault from GitHub in the web variant

The page without a hub reads the repository itself, from `https://api.github.com`, the only address in its `connect-src`
(`ui/web/pack.mjs`; the packer refuses a second one). It only reads, with a token the person types, and the vault is shown
read only. What it sends is the token, the name of the repository and the ids of its files; nothing of a folder that is
open goes there.

- **The token** is in the memory of the page and ends with it (`ui/src/web/github-vault.ts`): not in `localStorage`,
  `sessionStorage`, IndexedDB or the address. Every page opened from disk shares one origin in Chrome, so what is stored
  there another HTML file could read. The link to GitHub asks for a fine-grained token with *Contents: read* only.
- **The files** are checked against the blob id Git has for them, take the same limits and the same selection as a folder,
  and are data: nothing in them is run.
- **The limit.** A policy in the page cannot be made wider by a click, so it allows the address from the start. That
  nothing is asked before the person chose *GitHub …* and typed a token is held by the page's code. A script that got into
  the page could therefore send data to GitHub, where before it could send none; what keeps a script out is unchanged
  (`script-src`, Trusted Types, markup of a vault as text). `ui/e2e-web/github.spec.ts` checks the order and the storage.

## Showing the vault folder, choosing a folder and making a new vault (`POST /api/tasks/vault_reveal`, `POST /api/tasks/vault_pick`, `POST /api/tasks/vault_create`)

`vault_reveal` takes `{}` (any field is refused): the page names no folder. The hub shows the folder of the vault it reads in
the file manager of the system and answers with no path. On Windows it hands the folder to the system (`ShellExecuteW`, verb
`explore`, a folder only) and starts no program; macOS and Linux start `/usr/bin/open` and `xdg-open` with the folder as the one
argument, no shell. `TASKS_DESKTOP_EDITOR_LOG` makes it write `reveal <folder>` instead of starting anything.

`vault_pick` takes `{}` (any field is refused): the page cannot show a folder dialog with a path, so the hub shows the one of
the system on its own machine and answers `{ "path": "<folder>" }`, or `{ "path": null }` when the dialog was closed. The answer is the
person's own choice, put in the field of the form to look at and change; nothing is added by it (`vaults/add` asks again and
checks the folder). On Windows the hub shows the dialog itself (`IFileOpenDialog`), no program is started; macOS and Linux start
the dialog program of the system (`/usr/bin/osascript` with `choose folder`, `zenity` or `kdialog`; no shell, fixed arguments) as a
child of the hub that ends with it. Only one dialog is open at a time (`pick_failed`, 502, for the second), and a hub without an opener answers
`404 open_unavailable`. `TASKS_DESKTOP_EDITOR_LOG` makes it write `pick` and return `TASKS_DESKTOP_PICK_RESULT` (empty: closed).

`vault_create` takes `{ path, area, confirm: true }` and writes on the machine of the hub, so without `confirm: true` it does
nothing. The path must be absolute without `.` or `..`, its parent must exist, and the target must not exist or be an empty
folder (never a file, never a folder with something in it: nothing is merged or overwritten). The one exception is a folder that holds exactly the structure of the same area and nothing else, what an earlier try left when the second step was refused: it is taken as it is, so that the person can try again. The area must be a plain folder
name. It makes `<path>/<area>/ROADMAP/tasks`, the folders the engine looks for, and does not register the vault: the page
then calls `vaults/add` as for any folder. All three routes need a session and count as mutations.

## The camera and the microphone of the page

The page of the hub says `camera=(self), microphone=(self)` in its `Permissions-Policy` (the guard's
`GuardRules::with_page_capture`, appkit `SECURITY.md`): the detail of a task records a video or takes a photo as an
attachment (README, *Attaching*). The header is a ceiling, not a grant: the browser asks the person before it hands out
either device, for this origin, and the person can take the answer back in the browser. Nothing else of the guard
changes: the policy of the page names no source for it (the preview is the stream set on the element; the recording goes
to the hub as an upload like any file), the phone page under `/m/` keeps its own permissions (the microphone for a
voice note, no camera), and an answer of `hello` or of a route of data carries no permissions at all. The security
matrix holds the hub to this (`the_page_may_use_the_camera_and_nothing_else_changes`).

## Repository folders (`/api/tasks/repos`, `repos/image`, `repos/suggest`, `repos/add`, `repos/save`, `repos/open`)

The repo tiles are of this device: `repos.json` in the config folder (beside `config.json`), written by the hub alone,
whole and atomically (a temporary file and a rename). The page sends ids and texts; a path only when a folder is added
(`repos/add`), checked as a vault folder is (a whole path, not a network share, a folder that is there) and never sent
back, not in an error either. The document (`hub.repos`) names a repo by the last part of its folder (`label`), its
name, whether it has an image and its area, never by its path. `repos/save` takes the groups and names on the state the
page read (`rev`); another state is a 409 with the document as it is now. `repos/open` starts the file manager on the
folder of a tile, or Neovim in it, with the folder as the one argument (no shell); the page names the tile, never a
folder.

`repos/suggest` (`hub.repo_suggestions`) lists the folders directly below `REPOS_DIR` of the hub's environment that
are no tile yet, for the form of a new tile: their names only, never the path of `REPOS_DIR`; folders only (no file,
no name with a leading dot or a character a folder name cannot hold), sorted, at most 500 (`truncated` says that there
were more). This is the one place where the hub lists a folder for the page, and it is one level of one folder the
person named in their environment; a hub without `REPOS_DIR` answers with an empty list. `repos/add` takes such a name
in place of a path: a `path` that is one plain name is the folder of that name below `REPOS_DIR` and is checked like
any other (a name that is no folder there is a `400`); anything with a separator or a drive is a path as before, so a
name cannot climb out of `REPOS_DIR`. A paired phone reaches neither route.

What the hub reads in a repository folder is the image of its tile, and only what a fixed table names, in this order:
`logo.*` and `icon.*` in the root, then in `assets/`, `docs/` and `.github/`, then `favicon.*`, each with the
extensions `svg`, `png`, `webp`, `jpg`, `jpeg`; last the first image the `README.md` names, only as a plain relative path
(no `..`, no scheme, no query) and only from its first 64 KiB. No folder of a repository is listed. A candidate is read only as a regular
file (a link is not followed), of at most 512 KiB (looked at before and while reading), whose real path lies under the
real path of the repository, and whose first bytes are what its extension says; an SVG that holds a script is refused.
The image route (`repos/image?id=`) needs a session like every data route and answers with the type of the image,
`X-Content-Type-Options: nosniff`, no caching and `Content-Security-Policy: default-src 'none'; style-src
'unsafe-inline'; sandbox`, so nothing in it runs even if it were opened as a page. An `<img src>` does not send the
session: the page reads the image with it and shows it from a `blob:` address it made itself, which is why the policy of
the page allows `img-src 'self' blob:` (a `data:` image stays refused). The seal of the route does not reach that
address, and the refusal of a script is only a detection (an `onload` without `<script>`, a spelling it does not see,
would pass): an SVG of a tile is therefore drawn only as a background, never as `<img>`, like the images of an item
(below, "Images of an item"; `lib/pictures.ts`, `views/Picture.svelte`). A repository folder has no data class: nothing
of it but this image and the folder's last name leaves the hub, and only to the paired page of this device.

## The short report (`/api/tasks/brief`)

The page of the PC, and a paired phone only while it is switched on for phones at the PC and the phone sees every
area (the texts cannot be cut by area); a phone gets no author addresses. Headlines are withheld for private areas and
for what `brief.rs` (`headlines_allowed`) names.
The answer also lists the version tags of the span (names like `1.2` or `v1.2.3-rc.1`), only of repos whose
headlines are shown. The page adds `/api/tasks/machines` and `/api/tasks/decisions`, both closed to devices.

The web variant answers the same route itself, from the chosen folder only: it asks for the three file names the span
can have (`ui/src/web/brief-files.ts`, the limits of the hub) and hands on their text. It reads no repository and shows
a person their own folder, so it has none of the withholding above.

## The commits of the repositories (`GET /api/tasks/repos/commits`)

For the figures of a period the hub counts the person's own commits in the repositories of the tiles. The page names the
days (`since`, `until`, both `YYYY-MM-DD`), never a folder; the answer holds per tile its id, its name and the times of
the commits (seconds since 1970, at most 2000, `truncated` says when there were more), **no message, path, branch name,
author or address**. In each folder the hub runs `git` only for reading, as children of the hub like the status below
(no shell, a time limit, a limit for the output), with `core.fsmonitor` and `log.showSignature` of the checkout's config
switched off (both can name a program): the tips of the local branches, `user.email` and `tasks.commitAuthor` of the
git config (the addresses that are the person), and `git log --branches` with those as `--author`. A folder where git
knows no address is named as not read, not counted as none. The log of a repository is kept until a branch tip, the
address or the days change, and the answer for all tiles is given again for 60 seconds without asking `git`.

A repository of the work (the same test as for the files of repositories below) is not read on a private machine
(`NVIM_MACHINE_ROLE` is not `workstation`): commit times show working hours. The answer only says how many were left
out. A paired phone does not reach the route.

The sessions of the statistics take the same times (`GET /api/tasks/activity?by=session&repos=1`, without an area):
the hub hands the engine the numbers only, the newest 20000, without the repository of the vault itself (its commits are
read by the engine already). The route is not one of a paired device.

## The state of a repository (`GET /api/tasks/repos/status`)

The view *Repo status* shows, for each repo of the tiles, its checkout and the CI of its newest pushed commit. The page
names a tile (`?id=`, optionally `fresh=1`), never a folder. The hub starts two programs in the folder of that tile,
both as children of the hub (`appkit_core::child`: an absolute program found once on the `PATH` of this start, the
arguments as a list, no shell, 15 s, at most 1 MiB of output, ended with everything they started):

- `git -c core.fsmonitor=false status --porcelain=v1 -b --untracked-files=normal`: clean, changed files, commits ahead and behind. The
  `core.fsmonitor` of the checkout's own config is switched off: it names a program `git status` would start, and the
  folder of a tile may be a clone of somebody else's repository (a test starts a real `git` with a hook named as the
  `core.fsmonitor` of its checkout and shows that the hub's arguments do not run it);
- `gh run list --event push --limit 10 --branch=<checked-out branch> --json ...` (the branch only when `git` named a plain
  one; a red push to a side branch does not colour the repo), and for at most five failed runs of the newest commit
  `gh run view <id> --json jobs`: a run refused by the runner guard (every failed job failed only in its setup step) is
  *waiting for approval*, not red.

`gh` uses its own login; the hub reads no token and passes none on. The children inherit the environment of the hub
without what would point them at another repository (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GH_REPO`,
`GH_HOST` and the like). **A tile is a checkout the person trusts:** `git status` still runs what a checkout's own
config asks of it besides the file monitor (a `filter` of its `.gitattributes`, the config of its submodules), so a
folder unpacked from an archive of unknown origin should not be made a tile (decided: this sentence is the whole warning;
the view shows no hint per tile, as the person who adds a folder chose it). Both programs run with prompts switched off
(`GIT_TERMINAL_PROMPT=0`, `GH_PROMPT_DISABLED=1`) and `git` without optional locks. The questions are throttled per repo
in the hub, whatever the page asks: `git` at most every 5 s, `gh` at most once a minute (a `fresh` look asks `git`
again, not sooner than 1 s after its last answer (it waits for the rest of that second), and `gh` only when its answer
is older than 5 s), also after a failure; an
answer has the age of the moment it came. At most four programs run at a time for all repos together. One look at a repo at a time: a second
request for the same tile waits for the first and takes its answers. The jobs of a failed run are read once (a
finished run does not change). `TASKS_DESKTOP_NO_GH` (any value) makes
the hub never ask GitHub.

The answer (`hub.repo_status`) holds words of a fixed set, numbers, the name of the branch (only plain characters), the
address of the run and, for a commit that waits for approval, `testing ci trust <owner/repo> <sha>`. The address is
passed on only when it is exactly `https://github.com/<owner>/<repo>/actions/runs/<digits>`; the command only for
plain names and a hex sha (it is copied to be pasted into a shell). What `git` or `gh` wrote is never passed on (it may
name a folder): why there is no answer is one of `no_git`, `not_a_repo`, `no_folder`, `no_gh`, `login`, `offline`,
`no_remote`, `failed`. The page checks the address and the command again before it shows them. The route needs a
session and is not released for a paired phone.

## The vault and its git server (`GET /api/tasks/vault_sync`)

The hub looks every three minutes how far the vault is behind `origin` and moves it forward when nothing can be lost
(README, *The vault follows its server*; the code is `vault_sync.rs`). No request starts it, stops it or gives it an
argument: the route only says what the last look found.

- **How git runs.** A child of the hub (`appkit_core::child`): the program found on the `PATH` of the start, fixed
  arguments, no shell, no window, a time limit, a limit for the output. The only values in the arguments are the branch
  (what `origin/HEAD` names, else `main` or the branch checked out; plain characters only), commit and blob ids git gave, and paths below
  `_Telemetry/history`. It never asks: `GIT_TERMINAL_PROMPT=0`, no askpass program, `GCM_INTERACTIVE=never`. The login
  is the one git has on this machine; the hub reads no token.
- **What of the vault's configuration runs.** Not the hooks (`core.hooksPath` points at nothing for these calls), not
  `core.fsmonitor`, no housekeeping, no submodule. What does run is what a checkout cannot do without: a `filter` of
  `.gitattributes` the person has set up, the credential helper, and with commits of this machine a merge driver of
  `.gitattributes` and the program that signs. The vault is a folder the person trusts.
- **What may change.** `refs/remotes/origin/<branch>` by each look (`FETCH_HEAD` is left alone). The branch, the index
  and the files only by `git merge --ff-only --no-overwrite-ignore --no-autostash`, and only in a vault without any
  change and without a step under way. Git checks each file again before it replaces one. A write of the hub waits while
  files are replaced, and the move waits for a write that is under way.
- **Commits of this machine** the server lacks are made anew upon its newest one in the object store (`merge-tree
  --write-tree`, `commit-tree`); a conflict ends it there, with no file, index or branch changed. Then the files and the
  index move with `read-tree -m -u` (nothing that would replace an ignored file: the hub looks first) and the branch with
  `update-ref` from its old value, so a commit somebody makes in between is never dropped. In that case the files and the
  index stay at the new state while the branch is at the other commit: `git status` shows what came from the server as
  staged, and the hub counts it as changed and moves nothing until a person has committed or put it back. A program that
  signs has 30 seconds for a commit; one that waits for a passphrase is ended then, and nothing has changed.
- **The rows of figures** (`_Telemetry/history/*.jsonl`) may be changed, as the hub writes them. A file of them that the
  server changed too is written first: the rows of the server and each row that exists only here, in the file or in the
  index, under the lock the engine takes for it, as one rename. Then its entry in the index is set to the version of the
  server, so git has nothing to do in that file and does not open it. A step that fails puts the entry and the file back
  (the file only when nobody wrote it since).
- **What is left.** A program that writes a file of the vault without the hub, in the moment between git's look at that
  file and its replacement, loses that write, as with a `git pull` by hand. A hub that is killed during the move leaves
  files of both versions and `index.lock`; it then moves nothing more and says so.

The answer (`hub.vault_sync`) holds words of a fixed set, numbers and a time: no folder, no address of the server, nothing
git wrote. It needs a session and is not released for a paired phone. The event `vault_sync` of the stream carries
nothing; it says that there is a new look.

## Reminders by e-mail (`POST /api/tasks/reminders/mail`)

The view *Reminders* sends a choice of reminders to one e-mail address. The page names task ids and the address
(`{ to, ids, lang?, send?, digest? }`, at most 100 ids, 16 KiB); the hub writes the mail from the snapshot it holds and
answers with it (`hub.reminders_mail`: `subject`, `text`, `included`, `left_out`, `account`, `sent`, `digest`). **Only
the mail that was shown is sent:** `digest` is a SHA-256 over the address, the subject and the text, and a `send` must
name the digest of the preview. The hub writes the mail again from the list as it is at that moment and sends it only
when it is that very mail; otherwise (a task renamed, finished or moved meanwhile, another choice or address than the
one shown) it answers 409 `mail_changed`, sends nothing and tells nothing of the mail it would have been. The page
sends the address and the ids of the preview, not what its fields hold at that moment, and drops a preview whose
question was overtaken. **Only a task of a `public` or `internal` area is ever in a mail** (decision
2026-11-13): one of a private area, or of an area without a class, is left out and named by its id with the reason
(`private`, `unclassified`; `unknown` for an id without a reminder). The classes are those of this device
(`areas.json`), never something the page says. A mail holds the day, the time of day, the title (as one line, without
control characters, at most 200 characters) and the id of each task; nothing of its text and no path. The address is
one mailbox (`local@domain.tld`, ASCII, no space, comma, bracket or line break: nothing that could name a second
recipient or start a header); the subject is the hub's own words and a number.

The mail leaves through the mail account of the hub (`mail::Transport`, below). Without an account that is set up
(settings and password) `send` is refused with 409 `mail_not_set_up` and nothing leaves the machine; the preview still
answers (`account: false`) and the view offers to set one up. The route needs a session, is not released for a paired
phone (`MOB-02`, fail closed), and a refusal of the transport reaches the page as one line of at most 200 characters.

## The mail account (`GET` and `POST /api/tasks/mail_account`, `POST /api/tasks/mail_password`)

The hub sends mail through one SMTP account (`src/smtp.rs`, lettre). Host, port, the kind of TLS, the user name and the
sender address are `mail` of `config.json`; **the password is never in a file**. It is kept in the keyring of the
system through appkit's `appkit-keyring` (Windows: the Credential Manager, entry `appkit/tasks-desktop/smtp`, persisted
for the local machine; macOS: the login keychain; elsewhere the account cannot be used, `keyring: not_supported`).
`mail` refuses unknown keys like the rest of the settings, so a `password` written into the file by hand stops the
start with a message instead of being used.

* **The password goes one way.** `POST mail_password { password }` stores or replaces it, `{ password: null }` deletes
  it; no route gives it back. `GET mail_account` says only `password_set`, `keyring` (`ok`, `no_access`,
  `not_supported`) and `ready`. The page empties its field after every save. The hub reads the secret only to log in
  (`Secret::expose_for_use`, wiped when dropped); lettre's login holds a copy for the one connection.
* **The password belongs to one server and one login.** Saving an account with another host, port, kind of TLS or
  user (or a first account) deletes the password in the keyring before the account is kept: a typo in the host never
  carries it to another server, and the page asks for it again. A keyring that cannot delete it refuses the change.
  Only the sender may change and keep it. Every change counts a generation of the account: a mail reads the account
  and the password in one generation and is not sent when it changed meanwhile, and the outcome of a mail of an older
  generation does not rest the new account. A keyring that fails while a mail is sent gives one fixed line, its own
  words go to the console only.
* **A hub without an account never touches the keyring.** Asking it is an access to credentials, which an EDR
  watches; only a hub with an account in its settings asks it (once at the start, and on each change or mail). The
  hub's own tests use the kit's memory store, and a debug build (the browser tests) keeps the password in memory when
  `TASKS_DESKTOP_TEST_KEYRING=memory`; a release build ignores the variable.
* **Always TLS, always checked.** `security` is `tls` (TLS from the first byte) or `starttls` (STARTTLS that must
  succeed before anything else: a server that does not offer it gets neither the user name nor the mail). There is no
  plain kind. The certificate is checked against webpki-roots and the host (rustls, ring; TLS 1.2 or 1.3). The EHLO
  names `localhost`, not this machine.
* **Bounded.** One mail is one recipient (the address of `mail::valid_address`, set as the envelope's one recipient,
  never copied into a header by hand); the connection has 20 s, a mail as a whole 40 s, its answers included (below
  the 45 s of a round of the scheduler); an answer of the server is cut at 100 kB (lettre); the account sends at most 60 mails
  an hour, then refuses until the hour has passed (a loop of a page or of the scheduler cannot flood a mailbox).
* **Errors say nothing of the account.** A failure is one fixed line (`the mail server refused the login`, `... did
  not answer in time`, `... offers no STARTTLS`, `no secure connection ...`): never the host, the user name, the
  password or the words of the server. A field of the account that is wrong is named, not its value
  (`bad_mail_account`); host is a plain host name (no port, no user part, no URL).
* The routes need a session, take a small body, and are not released for a paired phone (`MOB-02`); the web variant
  has none (its page offers no account).
* **The scheduler mails on its own** (`remind_mail`, and the mails of `remind` and of meetings): only to the addresses
  the task or meeting names (`remind_to`, `notify_to`; at most 10, each checked as one address), only for an area of
  class `public` or `internal` (fail closed, decision 2026-11-13), once per task and day (`schedule.json`), and with
  the same limit of 60 an hour. After a mail failed the scheduler rests for 15 minutes (`smtp::REST_AFTER_FAILURE`):
  a refused login is not tried every minute. The last failure (its time and its one line) is in `GET mail_account`
  as `last_failure` until a mail goes out or the account changes. The mails of one round go out one after the other,
  and the first that fails ends them: a refused login is tried once a round, not once per notice and address.
  `schedule.json` keeps each part of a notice that went out (its push, the mail to each address, an address in any
  spelling is one): a notice that still owes a part (an address whose mail failed or was cut off by the round's time
  limit of 45 s, a mail while the account rests) is handed out again and sends only that part, so nothing goes out
  twice and nothing is lost while it is due. Manual sends from *Reminders* and the scheduler share the 60 an hour.

## Contacts (`GET /api/tasks/contacts`, `contact`; the operations `contact_new`, `contact_set`)

Two data routes behind a session (security matrix, `subjects/tasks.rs`). The PC gets the engine's documents as they
are. A paired phone (decided 2026-11-24: read and write) gets them cut (`device_cut::contacts`, `device_cut::contact`,
`MOB-02`, fail closed): only contacts of a `public` or `internal` area (`contact` of another area is `404` before the
engine is asked); never the file (`file`), the faults (`problems`) or the assets. A contact's mail addresses, numbers,
summary, text and notes (the *data*) reach a phone only for a `public` area, or for an `internal` one with the
settings' `meetings.internal_people` (`device_cut::contact_data`, the same switch as the people of a meeting); without
it the phone gets name, organisation, role, time zone and tags. The meetings of a contact (`history`) only of released
areas. A phone does `contact_new` (level `create`) and `contact_set` (level `change`) only where the data is released
(`403 not_for_devices` otherwise, `404` for an area it may not see), with the name and the fields of its form only
(`org`, `role`, `emails`, `phones`, `tz`, `tags`; `device_op_shape`); `contact_delete` is not for devices. Why the data
gate on writes: the engine's result and its inverse for Undo carry the old addresses and numbers. No message of the
hub or the page names an address or a number (the engine's errors do not; the cut empties an error's message anyway).
A phone's list is paged after the cut: the hub reads the engine's pages in its order and cuts them, `offset` and `limit`
count what the phone may see, `next_offset` leads to its next page and `partial` says there is more; no `total`, and
nothing that tells how many contacts a private area holds.
Tested in the guard matrix (`devices.rs`, `a_phone_reads_the_contacts_of_released_areas_and_writes_them_only_where_their_data_is_released`,
`a_phone_pages_the_contacts_after_the_cut_not_over_all_areas`).

## Lists for a phone (`GET /api/tasks/checklists`, `checklist`; the operations `entry_add`, `entry_set`)

A paired phone gets the lists cut (`device_cut::lists`, `MOB-02`, fail closed): only lists whose class (`list.md`, said by
the engine) is `public` or `internal`; every other list is "no such list", in a read, a write and an upload alike. It
writes entries only (`entry_add` at `create`, `entry_set` and a photo at `change`, `op_shape`), never a list or its class.
A phone may choose the `id` of a new entry, so that a write sent again after its answer was lost makes no second entry
(the engine answers `exists`). It is taken only in `entry_add` and in one form, `<list>/<yyyymmdd>-<hhmmss>-<32 lower-case
hex digits>`, of the list the write names: no other file name can be chosen, and the random part hits no entry that is
there. `fields` (an entry made again with its time and state) stays refused. Limit: an entry that was deleted on the PC
before the phone sends its write again is made again.
Tested in `device_cut/lists.rs` and against the engine in `hub-testkit/tests/it/real_lists.rs`
(`an_entry_sent_again_under_its_id_is_there_once`).

## Finished tasks for a phone (`GET /api/tasks/finished`)

A data route behind a session (security matrix, `subjects/tasks.rs`), released for a paired phone at `read` for the
task calendar of the phone page (tasks-mobile `taskCalendar.ts`, decided 2026-12-07). The PC gets the engine's document
as it is. A phone gets it cut (`device_cut::finished_entry`, `MOB-02`, fail closed): only tasks of a `public` or
`internal` area, each with the fields of `FINISHED_FIELDS` (id, title, the days, prio, kind, effort, tags, actor,
category, severity, phase, outcome, xp); never the file, the plan (a plan of a private area would tell of it), the
commits, the CI state, the learning point or `outcome_reason`. The hub asks the engine area by area, with `area`, and
only for the released areas the hub knows (`device_areas`); it merges the pages in the engine's order (the day it was
finished, newest first, then the id), at most 120 pages of 100 over all of them. Neither the answer (`partial` too) nor
the number of questions to the engine depends on an area the phone may not see. `offset`, `limit`, `total` and
`next_offset` count what the phone may see, `partial` says the walk stopped at those 120 pages. A page after the first
of an area asks one task back and must begin with the last one read and say the same `total`; otherwise a task was
finished or opened again between the pages, and the walk begins anew (three times, then `503 busy`, try again). What a
question was given is held for the state of the vault and of the finished tasks (every change of a Backlog the watcher
sees), at most `DETAILS_TTL`, so the next pages of the same question ask the engine nothing. The table that holds them
(`Details`, shared with the task documents) is bounded by bytes as well as by number: at most `DETAILS_BYTES` (16 MiB)
for all entries, the oldest going first (an entry written anew counts as the newest), and an answer over
`DETAILS_ONE_MAX` (4 MiB) is not held at all (asked anew next time); tested in `runtime.rs`
(`entries_over_the_byte_budget_push_out_the_oldest`, `an_entry_too_large_is_not_held`,
`an_entry_written_anew_is_not_the_first_to_go`). The walk of a phone's question is held in pieces of at most
`FINISHED_PIECE` (1 MiB, a size, not a further bound) of tasks, each one entry, under the number of the walk (pieces of
two walks never mix), and one small entry for the walk that names where each piece begins: a walk over 4 MiB is held
too. The pieces and that entry are one group (`Details::put_group`): pushed out, replaced and dropped together, so no
piece is left without its entry. A walk whose pieces do not fit in the table on their own (over `DETAILS_BYTES` or
`DETAILS_KEPT` together, or a piece over `DETAILS_ONE_MAX`) is not held at all and pushes nothing else out; each page
then reads it anew. A page is cut only from a walk of which every piece is still held, never from a part of it
(`runtime.rs` `a_group_is_pushed_out_as_a_whole`, `a_group_put_anew_or_dropped_leaves_no_entry_behind`,
`a_group_over_the_budget_is_not_held_and_pushes_nothing_out`; `routes.rs` `held_walk_rules`; `devices.rs`
`the_pages_of_a_walk_over_four_mib_are_read_once`). Left out: `stats`,
`undated` and `digest`; `incomplete` names only released areas. An `area` that is not released is `404` before the
engine is asked; `plan` and `ci` are `403 not_for_devices` (the count of a plan of a private area would tell of it).
Tested in `devices.rs` (`a_phone_reads_the_finished_tasks_of_released_areas_counted_after_the_cut`,
`the_finished_tasks_of_a_private_area_change_nothing_a_phone_can_see`, `a_task_finished_between_two_engine_pages_is_counted_once`,
`the_pages_of_one_question_are_read_once_until_the_finished_tasks_change`).
The finished task of one id (`task?id=&finished=1`, capability `task_finished`, the desktop page's look-up of a
finished task) is not for a phone: `400 bad_query` before the engine is asked, for a released area as for any other, so
the answer tells nothing of an area (`devices.rs`
`the_finished_task_of_an_id_is_read_for_the_pc_and_refused_to_a_phone`). For the PC it is held under the count of
changes of the finished tasks as well as the snapshot (`the_finished_task_of_an_id_is_read_again_after_a_change_of_a_backlog`).

## Plays into (`touches`) for a phone

A paired phone gets `touches` (capability `touches`) in the cut of the snapshot and of a task (`device_cut::task_entry`,
`device_cut::touched`, `MOB-02`, fail closed), only with what it is given itself: at a task the plans it plays into that
are among the plans and projects the phone is given (`released_plans`: its own area and every area it holds released);
at such a plan the plans it plays into (the same rule) and `touched_by` with the plans of that rule and the tasks of
released areas. `touched_by.open` is counted again over those (the open tasks of released areas that name the plan, and
the members of the plans that stay), never the engine's count, which holds the tasks of every area. A list left empty
leaves its field out, as the engine does; a plan played into only from what the phone may not see has no `touched_by`.
Tested in `device_cut.rs` (`touches_reach_a_phone_with_only_the_plans_and_tasks_it_is_given`).

## Who works on a task (`claim`) for a phone

A paired phone gets the `claim` of a released task (capabilities `claims`, `claim_place`) in the cut of the snapshot and
of a task (`device_cut::claim_entry`, `MOB-02`, fail closed), field by field: who, since when, until when, `expired`, the
machine with its role, the machine the work runs on, the place (repository, worktree and branch by name, or the words
said by hand) and the title of the chat. Never the address of the machine (`ip`) and never the id of the chat; a field
the cut does not know stays on the PC. The status and the counts stay the ones of the files: the page shows a claimed
task as in progress itself. Tested in `device_cut.rs`
(`a_claim_reaches_a_phone_without_its_address_and_the_id_of_its_chat`).

## Calendar entries (`GET /api/tasks/time_entries`, `ops` `time_*`)

One data route behind a session (in the security matrix, `crates/hub-testkit/src/subjects/tasks.rs`). It is not released
for a paired phone: the guard keeps it from a device, and the handler refuses one again with `403 not_for_devices`
(`server/time.rs`). The query is plain (`parse_query`): two days `YYYY-MM-DD`, both needed and at most 400 apart, an
area name, one type word, a tag and a source of letters, digits, `_ . -`, and the calendar (`work` or `study`, the private
study time, as closed to a phone as the rest); anything else is `400` before the engine is asked. The answer is the engine's document as it is. The operations `time_add`, `time_set`,
`time_remove`, `time_log` and `time_import` are in the list of `ops` (`OPS_ALLOWED`) and refused to a phone like every operation it
is not released for. `time_import` carries a `time-blocks/1` document the person picked: the page reads the file as text
and checks only its shape (`readBlocksFile`, at most 240 000 bytes); the engine checks every entry (types, times, keys,
the source) and writes nothing of a document it refuses. A note of an entry is untrusted text: the page shows it as text,
never as markup. The web variant judges the query the same way (`timeEntriesParams` in `ui/src/web/hub.ts`, tested
against the same cases).

The recorded time per learning path (`GET /api/tasks/time_by_path?since=&until=&area=`, view Learning time) is guarded
the same way: a route behind a session, `403 not_for_devices` for a paired phone, the same window and area judged before
the engine is asked. It tells private study time (`<area>/STUDY/`) beside work, so no phone view may ask for it.

The types of the entries (`GET /api/tasks/time_type_list`) are a read without parameters (`400` with one), `403
not_for_devices` for a paired phone. The names, marks and notes come from `time-types.json` of the vault and are untrusted
text: the page shows them as text, and the colour of a category is a number from 1 to 12 that picks a class of the page
(`colourClass`), so no word of the file reaches a class name or a style. Their changes (`time_type_set`,
`time_type_remove`, `time_category_set`, `time_category_remove`) go through `ops` like every write, on the version of the
file that was read (`if_match`), are refused for a paired phone, a dry run too, and are judged by the engine, which
writes nothing of a value the file may not have.

## Other calendars (`GET` and `POST /api/tasks/calendars`, `GET /api/tasks/calendar_events`)

A source is an `.ics` file of this machine or a published calendar link, per vault and per device (`calendars` in
`config.json`). Its events are read by the engine (`time_read_ics`) and **written nowhere**; the hub holds the text in
memory only, so nothing of a foreign calendar is on disk or in git because of the hub.

- **The link is a secret** (whoever has it reads the calendar). It is kept in the keyring of the system only
  (account `ics-<id>`); the settings keep its host and last characters, no answer and no error text holds it. A system
  without a keyring takes no link. A link with a user name or a password in it is refused.
- **Where a link may lead:** `https` only (`webcal://` is read as `https://`), certificates checked against the roots of
  webpki, no proxy of the system, at most 3 redirects, each to `https`; only public addresses, for the name (resolved by
  the hub) as for a literal address, so that a link cannot reach a service of this machine or the local network. A
  redirect gets no `Referer`, so the next server does not learn the link.
- **Limits:** 240000 bytes (the engine's limit), 20 s for a fetch, 10 s for a file (one that hangs, on a share that does
  not answer, is not asked again before it does), 50 s for all sources together, 8 sources per vault, a window of 400
  days. A link is
  asked again after 15 minutes (a failed one after a minute), with `If-None-Match` and `If-Modified-Since`.
- **A file** is an absolute path ending in `.ics`, read on each request, at most 240000 bytes.
- **What the page does with an event:** its text is shown as text, hidden characters made visible. Its link is one only
  when it is an `https` address without a user name; the page opens nothing by itself, and the person's click opens it in
  a tab of its own without `opener` and without a `Referer`. The symbol of a source is one of four the page draws; no
  picture is loaded for it.
- **Not for devices:** no paired phone reaches these routes (guard, and the handlers refuse it too).
- **What a paired phone may read:** `GET /api/tasks/calendar_released` alone. Each source has a class (`class` in
  `config.json`): `private`, what every new one is and what one without the word is, or `devices`, set only by the person
  on the PC and taken back there. Only the sources of the class `devices` are read for it, and one taken back while it is
  read is left out. A phone is told the name of the calendar and of each event the day, the times, the title and an
  `https` link without a user name; never tags, a description, people, the path or the host of the source, or why one
  could not be read. The window is 14 days at most, from yesterday to 14 days ahead, and a phone cannot make the hub ask a
  link again. What a phone has read stays on it as the phone page keeps it: taking a source back does not reach it there
  before its next question.
- **In the web variant** (`ui/src/web/calendar-files.ts`, the same two routes answered in the page) a source is a file
  the person chose in the browser's own dialog; a path or a link is not taken, and the policy of the page names
  no address of a calendar (`connect-src https://api.github.com`, for a vault on GitHub only). The browser keeps the handle, the name and the symbol in IndexedDB (`tasks-web-calendars`, per
  folder), never the text or an event; *Forget* of a folder takes them away. Handles are not told apart between pages
  from disk (they share the origin `file://`), as those of the folders are not. A file inside the open folder is refused,
  and so is one whose place the browser cannot tell.
- A debug build can be told to trust the certificate of a test server on this machine
  (`TASKS_DESKTOP_TEST_CALENDAR_ROOT`); a release build ignores it.

## Calendar entries as a file (`GET` and `POST /api/tasks/time_export`)

The one place where the hub writes a file outside the vault on the word of the page: the calendar entries as `.ics`, into
a folder the person sets (per vault and per device, `time_export` in `config.json`). The private study time, the meetings
and the open tasks with a date are calendars of their own (`?calendar=study|meetings|tasks`, kept in
`time_export_calendars`): each is off until the person sets it, with *busy* titles, and nothing of one goes into another.

- **What goes in:** the engine makes the text (`time_export_ics`): times, and *busy* instead of the titles unless the
  person chose the titles; never tags, notes or people. A file in a synchronised folder leaves this machine, so busy is
  the default everywhere, also for `tasks-hub time export <file>`. The document of the engine names its calendar: one
  that is not the calendar asked for is refused, so the study time cannot end up in the file of the work time.
- **Where to:** an absolute path of a folder that exists and lies outside the vault, and a plain name ending in `.ics`.
  The content is never the page's. A file of that name is replaced only when it is empty or a calendar exported from
  here (by the `PRODID` line the engine writes for this calendar); a document, a calendar of another program and another
  calendar of the vault are left as they are and named, and two calendars cannot be set to one file, so the route cannot overwrite them. The text goes into a file beside it that is then renamed; a failure leaves
  the old file.
- **How often:** on request, and with the switch on (off by default) at most once a minute, only when the text changed.
- **Not for devices:** no paired phone reaches the route (guard, and the handlers refuse it too): it may not choose a
  folder of this machine.

## Calendar entries under an address of this PC (`GET` and `POST /api/tasks/time_feed`)

A calendar program has no session, so it cannot ask the hub. When the person switches it on (per vault and per device,
`time_feed` in `config.json`; off by default), the hub opens **a second listener that serves one document**: the calendar
entries as `.ics` at `http://127.0.0.1:<port>/feed/<token>.ics`. The guard of the hub is not opened for it, and nothing
else can be reached there.

The private study time, the meetings and the open tasks with a date have **an address each** (`?calendar=`, kept in
`time_feed_calendars`), each off by default, with a port, a token in the keyring, a choice of titles and a word for the local network
of its own: an address given away tells nothing of the other calendars, and one is renewed or taken back while the others
answer on. All points below hold for each of them.

- **Loopback:** it binds `127.0.0.1` on a port of its own that stays the same.
- **The local network only on a second word** (Options › *Calendar address*, `net` in the settings of the feed; off by
  default, and off again when the feed is switched off). Then a listener of its own binds **one** address of this PC that
  the person chose, on the same port. Only a private IPv4 address (RFC 1918) that this PC has at that moment is taken,
  checked again before every bind: never `0.0.0.0`, a public or a Tailscale address. A program that asks from an address
  that is not private is hung up on. **The choice holds for the network it was made in**, told by its router: the
  address and the hardware address of the default gateway of that network card, as the system knows them from its own
  traffic (no right is needed and nothing is scanned; Windows may ask that one router for its hardware address). The
  settings keep a hash of them (`net_mark`). In another network with the same address, or in one that cannot be told (no
  router, or a hardware address many networks share, as of VRRP), nothing is answered until the person chooses again:
  looked at before every bind, every 15 s while it listens (then the listener is closed), and before the calendar leaves.
  A choice from before that has no `net_mark` and has to be made once more. It does not protect from somebody in the
  strange network who gives his router the hardware address of yours. Its limits are its own, so nobody in the network uses up those of this PC. The rest of
  the hub stays on loopback. **That way is plain `http`:** whoever reads along in that network learns the token and the
  entries; the dialog says so, and *New address* ends a token that got around.
- **The token** is 256 random bits, compared in constant time. It is kept in the keyring of the system only (account
  `feed-<id>`), never in the settings, a log or an error; a system without a keyring has no address. The state of the
  route does not hold the address; it is told when it was just made or on request. A new address ends the old one and
  its open connections at once, and so does switching off, which also deletes the token.
- **Everything else gets the same `404`:** a wrong token, another path, a query, another `Host` than `127.0.0.1:<port>`
  or `localhost:<port>` (in the network: than the chosen address and port; DNS rebinding), a request with an
  `Origin` or from a page of another site.
- **Limits:** a head of at most 8 KiB within 10 s, 8 connections at a time, in the local network at most 2 of them
  for one sender (one device that says nothing leaves the others 6; four of them, or one device with four addresses, still take all), 60 answers
  a minute, and wrong requests are counted apart so that they do not use up those. All addresses of a vault share these
  limits (those of this PC and those of the network apart), so four calendars open no more to anybody than one; a
  device that fetches all four at the same moment gets two of them and the others when it asks again, and whoever has the address of one can use up the answers of the
  others there for that minute. The engine is asked only when an entry changed or an hour began.
  Only `GET` and `HEAD`; `ETag` and `Last-Modified` keep a program from fetching the same text again.
- **What goes in** is the text of the calendar file above: times, and *busy* instead of the titles by default.
- **What it does not protect against:** the calendar program keeps the address and the entries as it likes, and may
  send them on to its own account. Another program of the same user that learns the address reads the entries.
- **Not for devices:** no paired phone reaches the route (guard, and the handlers refuse it too).

## Meetings (`GET /api/tasks/meetings`, `meeting`, `meeting/ics`, `meeting/thumb`, `meeting/transcript`)

Five data routes, each behind a session (they are in the security matrix, `crates/hub-testkit/src/subjects/tasks.rs`).
`meeting/ics`, `meeting/thumb` and `meeting/transcript` are not released for a paired phone: the guard keeps them from a device (`MOB-02`),
and each handler refuses one again with `403 not_for_devices`. The query is plain (`parse_query`): days `YYYY-MM-DD`,
an area name, one status word, an id `<area>/<slug>`, a limit of 1 to 100; anything else is `400` before the engine is
asked. `meetings` and `meeting` pass the engine's documents on to the PC as they are. A paired phone (released at
`read`) gets them cut field by field (`device_cut::meetings`, `device_cut::meeting`): only meetings of a released area
(`meeting` of another area is `404` before the engine is asked), the tasks they name only of released areas; never
their file and folder (`file`, `folder`, `assets`, `cover`, `image`, an icon that is a file), whom notices go to
(`notify_to`) or the faults of the file; no count over the vault (`total`, `next_offset`; the list says `partial`). The
address to join, the recording and the address of a document leave only for a `public` area, or for an `internal` one
with the settings' `meetings.internal_links`, and only as `http(s)`; a document that is a path or a file of the folder
is given as text, and where the addresses may not leave, the section `## Unterlagen` / `## Documents` is left out of
the body too. The people of a meeting (the list and its count) reach a phone of a `public` area, of an `internal` one
only with the settings' `meetings.internal_people`; in either case as number, name and tick only, never an address or a
role, and the section `## Teilnehmer` / `## Participants` of the body (it holds the addresses) is left out for every
class. The writes are
operations of `ops`; a phone may write a line of the minutes (`meeting_capture` at `change`, with `kind` `text`,
`task`, `decision` or `question`, `text` and `at`; or `photo` / `audio` with `asset` naming one plain file name in
`assets/images/` / `assets/audio/` of the meeting, as its upload put it there; no other folder, no `..`, no
`if_match`: `device_op_shape`), and tick a participant (`meeting_attend` at `change`, by `n` or `name`, `present`)
only where the people may reach it (a `public` area, an `internal` one with `meetings.internal_people`; otherwise
`403 not_for_devices`). Every other meeting operation is refused to it (`device_op_level`).

The upload is no way around this. A paired phone attaches to a task, and a photo or a voice note (`kind=image` or
`kind=audio`, nothing else) to a meeting of a released area: the engine's `attach` takes a plan, a project, a learning
path or a meeting under the same id when no open task has it, so for a device the upload first asks the engine for the
task (`task`) and, for those two kinds only, for the meeting (`meeting` of that very id). When it is neither and the
dry run of `attach` would still find a file, the answer is `403 not_for_devices`, before any byte of the file is
taken; when the dry run finds nothing, the phone gets the engine's refusal as before (`not_found`). The transfer may
take minutes, so the hub asks again right before the real `attach`: a task finished or a meeting gone meanwhile (what
the id names is no longer what was asked for) gives `404 not_found` and nothing is attached. Tested in the
guard matrix (`crates/hub-testkit/tests/it/devices.rs`)
and against the real engine (`real_meetings.rs`).

Nor does a phone write chapters through it. `chapters_set` is no operation of a device, and a file it would attach under
a name the engine reads as chapters (`<name>.chapters.vtt`, whatever the case) is refused with `403 not_for_devices`
before any byte is taken (`upload.rs`, `is_chapters_name`, on the cleaned name; tested in `devices.rs`). The PC may
attach such a file.

`meeting/ics` is a download (`Content-Disposition: attachment`, `text/calendar`, `nosniff`, a sandboxing CSP, not
kept): nothing is mailed or sent. It follows the class of the meeting's area, read from the id, never from the page,
fail closed: private and unclassified give `403 not_released`; `internal` gives no participant and its address to join
only with `meetings.internal_links`; `public` gives the address and the participants with a plain address (one `@`, no
character that ends a value or a line). Text values are escaped as RFC 5545 says (control characters dropped), so a
title cannot add a property of its own. The sequence of each invitation is kept in `ics-sequence.json` in the settings
folder (at most 5000, the least asked for go first).

`meeting/transcript` reads only the file the engine names in `transcript` (an engine with `meeting_call_files` takes
there only a link or a name directly below `assets/transcripts/`): the hub asks the same again
(`meetings::transcript_source`): a meeting with a folder, the path relative with plain parts, directly below
`assets/transcripts/`, an ending of text (`vtt`, `srt`, `txt`, `md`; a `.docx` is a file of the meeting but never
read), inside the meeting's folder and the vault once every link is followed, at most 4 MiB
(`MAX_TRANSCRIPT_BYTES`). It is answered as `text/plain; charset=utf-8` with `inline_named` and the seal of `asset`;
the page shows it only as text (Svelte escapes it), never as HTML. Anything else is `404 no_transcript`.

`meeting/thumb` reads only a file below the meeting's own folder: the path the engine names (`cover`, `image`, or a
board under `assets/boards/`) must be relative with plain parts (no `..`, root, drive, colon or backslash), and once
every link is followed (`canonicalize`) the file must still lie inside that folder and the folder inside the vault (a
meeting's folder that is a link out of the vault reads nothing there). A picture is at most 20 MB and is
decoded by the `image` crate (PNG, JPEG, WebP only, told by its first bytes; at most 12000 px on an edge and 256 MiB of
memory), then written anew as a PNG of at most 96 px: what reaches the page is the hub's own PNG, not the file. A
board's drawing (SVG, at most 2 MB) is passed on as it is, with `nosniff` and `default-src 'none'; sandbox`, so it is a
picture to an `<img>` and runs nothing when opened. The small pictures are kept in `cache/thumbs/` of the settings
folder, named by a hash of the source's path, size and time of change, at most 1000 (the oldest go first); nothing is
written into a vault.

## Uploads (ASVS 5.0 V5, file handling)

Every way a file gets from a page (or a phone) into the hub, by the points ASVS V5 asks for. *Lücke* marks what is not
met, with where it is; what this change closed says so.

| Way | Allowed types | Largest | Name | Where it lands | Retrieval |
| --- | --- | --- | --- | --- | --- |
| `POST /api/tasks/upload` (attachments: `AttachBar`, `PendingAttachments`, a drop on `Detail`; photo and voice note of `MeetingMinutes`; recordings of `capture.ts`; the same route for a paired phone) | by ending of the cleaned name (`appkit_hub::upload`, which does every check of this row; the lists: `TYPES` in `upload.rs`): with `kind` only that kind's (`image`, `screenshot`, `video`, `audio`, `transcript`: `vtt srt txt docx md`); without, documents, data, archives and the media kinds. An ending on no list (`exe`, `bat`, `cmd`, `ps1`, `sh`, `html`, `js`, ...) or none: `415 unsupported_type`. A picture, video or recording must also begin like its format (`content_matches`: the first 16 bytes, after the transfer, before the engine is asked): else `415 unsupported_type`, the file is removed | 2 GiB, or `upload_max_mb` of `config.json` (`DEFAULT_UPLOAD_MAX_BYTES`): `413 too_large` at once when `Content-Length` says more, else when the stream passes it. All uploads on their way together may hold at most twice that on the hub's disk (`ROOM`, held from the announced size, else as the bytes come, given back when the file is gone): the one that would pass it is `503 upload_busy` | `X-Upload-Name` is percent-decoded; a control character, a format character (bidi override) or a `..` part: `400 bad_name`; else the last part of a path, letters, digits and `_ . -`, at most 120 bytes, a Windows device name gets a `_`. The file in the hub's folder has a name the hub makes (`u<time>-<pid>-<n>`) | the hub's `uploads` folder below its configuration (never the vault, never the web root), `create_new`, removed whatever the engine said; the engine copies it below `assets/` of the task or meeting | the hub serves no file by this route. An image of the asset can be read back only by `GET /api/tasks/asset` (below), `repos/image` and `meeting/thumb`: each answers `Content-Disposition: inline; filename="..."` with a name the hub makes from letters, digits and `._-` (`inline_named`) |
| `POST /api/tasks/board` (`BoardEditor`) | no file: `ink` (text) and `svg` (text that starts with `<svg`) in a JSON body; a picture behind the strokes is a JPEG that the page made itself and put in the text | 48 MiB (`BOARD_MAX_BYTES`, `413`) | `name`: letters, digits, `-`, `_`, no dot, at most 80; the files in the hub's folder are named by the hub (`b<time>-<pid>-<n>`) | as above, then `assets/boards/` by the engine | `asset` (the strokes as `application/json`) and `meeting/thumb` (the preview), sealed |
| `attach` from the clipboard or the newest screenshot (`POST /api/tasks/ops`) | what the engine finds: an image | the engine's | the engine's; the request names no path | below the task, by the engine | as the first row |
| a JSON file in `IntentDialog` | the page reads it itself (`.json`) and sends the text to `intent`; nothing is stored | 64 KiB | none | nowhere | none |

Retrieval. The hub hands out only these: `asset` (an image kind or the strokes of a board, `Content-Type` by that kind,
`nosniff`, `default-src 'none'; style-src 'unsafe-inline'; sandbox`, `no-store`), `meeting/thumb` and `repos/image` (the
hub's own PNG, or an SVG with the same seal), `meeting/transcript` (text, sealed), and `meeting/ics` (`Content-Disposition: attachment`, `text/calendar`,
`nosniff`, sealed), and `report_file` (a file a report names, below). A file with another ending (a PDF, an archive) is
never served by the others: the vault is read by the engine or
the person's own programs. The upload folder is never served. A recording is handed on by `media` alone (below).

The web variant (`ui/src/web`) has no hub and no upload: it writes into the folder the person chose, and is not part of
this section (WSEC-06).

What the phone page (`tasks-mobile`, not in this repository) does can be read off the hub's route only: it uses the same
`upload` route with `kind=image` or `kind=audio` (a photo, a voice note) and `exact=1`, so the limits above hold for it
too; whatever it checks before sending is its own and not looked at here.

Gaps, as of this change:

* closed: no limit on the size (`upload.rs`, `upload`: the old text said "of any size"); no allow-list of types
  (anything was taken, `.exe` and `.html` included); a name with a control character or a `..` part was silently made
  into another name instead of refused; the content was not checked against the ending (a file named `a.png` that is no
  picture was taken). Tested in `crates/hub-testkit/tests/it/write_route.rs`, in `upload.rs`, and with every check in
  `upload.rs` of appkit-hub.
* **Lücke** (low): `asset`, `meeting/thumb` and `repos/image` send no `Content-Disposition`
  (`assets.rs`, `asset`; `repos.rs`, `repo_image`). An SVG opened on its own runs nothing (sandboxing CSP, `nosniff`),
  and the page reads the image with `fetch` into a `blob:`.
* **Lücke**: the hub checks of a board's `ink` only that it is not empty (`boards.rs`, `board`); that it is the
  drawing is the engine's check (50 MiB each).
* **Lücke**: no quota. One upload is limited, the sum is not: a session can fill the disk with files of 2 GiB, one after
  the other, within the rate of the writes (`post_limit`). The disk is asked for the room first when the size is known
  (`507 disk_full`).
* not done, not asked for at this level: a scan for malware.

## Whiteboards (`POST /api/tasks/board`)

One route behind a session (in the security matrix), not released for a paired phone (the guard keeps it from a device,
the handler refuses one again with `403 not_for_devices`). The body is JSON of at most 48 MiB with exactly the fields
`id`, `name`, `if_match`, `ink` and `svg` (another field, `upload_dir` say, is `400`): an id `<area>/<slug>`, a name of
letters, digits, `-` and `_` without a dot, an etag `sha256:` and 16 hex digits, the board as text and an SVG of it.
The hub writes the two texts to its own upload folder under names it gives (`b<time>-<pid>-<n>.json`, `.svg`; nothing of
a path comes from the page), asks the engine for `board_save` (format `ink`) and removes both files afterwards, whatever
came of it. Where the board goes is the engine's: below `assets/boards/` of the item, replaced only on the version read.
`board_save` is not an operation of `ops`: a request there cannot name the upload folder, and the page never names one.
Tested against the real engine (`real_meetings.rs`) and in the guard matrix (`devices.rs`).

## Images of an item (`GET /api/tasks/asset`)

One data route behind a session (in the security matrix), not released for a paired phone (the guard keeps it from a
device, the handler refuses one again with `403 not_for_devices`). The query is plain (`parse_query`): `kind` one of
`task`, `plan`, `project`, `path`, `meeting`, `checklist`, `time`, an id `<area>/<slug>` (for `time` a day,
`<area>/<date>` or `<area>/STUDY/<date>`), and `file` a path that starts with `assets/`, has plain parts (no `..`, `.`, empty part, root, drive, colon, backslash or control character) and an image kind
(`png`, `jpg`, `jpeg`, `webp`, `gif`, `svg`), or the strokes of a board (`assets/boards/<name>.ink.json`, given as
`application/json` with the same seal); anything else is `400` before the engine is asked. The folder is never the
page's: for a task, a path and a meeting it is the folder of the `file` the engine names, and only when the engine says
the item is in its folder form (`folder: true`), so the folder of all plain tasks is no item's; for a plan and a project
it is `<area>/ROADMAP/plans|projects/<slug>/`, for an entry of a checklist `_list-<list>/<slug>/`. The files of a calendar
entry (`time`) lie beside the day file, `<area>/TIME|STUDY/assets/<aid>/<kind>/<name>`, and that `assets/` holds those of
every entry of the calendar: a file is handed on only while the engine lists it (`assets` of `tasks.time_entries`) for an
entry of the day asked, so a file whose entry is gone, of another day, or in a folder that is no kind is `404`
(`time_file`, tested with the engine in `real_assets.rs`). Once every link is followed (`canonicalize`) the file must lie below
`assets/` of that folder, and the folder inside the vault. A picture is at most 20 MB, a drawing 2 MB (`413`). The bytes
are passed on as they are, with their media type by the kind, `nosniff`, `default-src 'none'; style-src
'unsafe-inline'; sandbox` and `no-store`: opened on its own an SVG runs nothing.

The page reads the image with the session into a `blob:` address of its own and draws it only as a picture (rule E12 of
the learning paths: an SVG is a picture, never markup of the page; the page's CSP has `img-src 'self' blob:`). A raster
image (`png`, `jpeg`, `webp`, `gif` by the type of the bytes) is an `<img>`; an SVG, and bytes of any other type, only
the background of an element with `role="img"` and its description (`lib/pictures.ts` notes the kind when it makes the
address, `views/Picture.svelte` draws it, at the picture's own size measured by an image that never enters the page).
The type of the bytes is that of the extension of the file's name, set by the page itself (`pictureAddress(blob,
name)`), never the type of the hub's answer; and a raster picture is drawn only when its first bytes are of the kind its name
says (`pictureOf`, the same check the hub makes of an upload). An SVG named `.png` is therefore said missing, never an
`<img>` of an SVG (a browser test holds such a file).
Why (found 2026-12-14, Stefan's choice of 2026-12-15): the browser offers an `<img>` to be opened on its own ("Open
image in new tab", a middle click, a drag into the address bar). A `blob:` address opened there is a document in the
origin of the hub, and it inherits neither the CSP of the page nor the seal of the route (`sandbox` is a header of the
route's answer, and the page made the blob of its bytes): an SVG ran its `onload` and `<script>` there, with the
storage of the origin and requests to `/api`. No browser of the matrix (Chrome, Edge, Firefox, Safari) offers a
background image to be opened or dragged. What stays: the address can still be read in the developer tools (and in
Firefox under Page Info › Media) and pasted by hand into the address bar. Neither counts: no click on the picture leads
there, the address lives only as long as the page that made it, and copying it out of a tool for developers is the
same step as pasting code into the console (what a person does there runs with the rights of the page anyway); a
shared vault can put an SVG in front of a person, not lead them through those tools. The link *Open in its
own window* of the large view (`ImageViewer.svelte`) is there for a raster picture only, with `noopener`; an SVG has none. Weighed and set aside: a mask (one colour only), rastering to PNG (blurred when zoomed; the reports of a
day do raster their SVG, `ReportFile.svelte`), a sanitizer (a new dependency and a second Trusted Types policy), a
sealed route with a one-time token in the address (a change of the session model). The browser tests open every
address the page offers (`src` of an `<img>`, `href` of a link) in a tab of its own and check that nothing runs there
and no other host is asked (`ui/e2e/images.spec.ts`). The
Markdown reader of appkit-ui keeps the address of an image only when the page asks for the images of an item
(`parseMarkdown(text, { assets: true })`, `safeAssetPath`), and draws only a `blob:` address (`drawableImageUrl`),
through the kit's `Picture.svelte`: the page names the SVG addresses (`ImageSource.background`), and those are drawn as
a background as below; the file view of the kit (`FileView`, the files of a report) does the same for a file named
`.svg`; an
image of another host, `data:` or a path outside `assets/` stays its description and is never fetched. The addresses
are given back when the view goes (`URL.revokeObjectURL`). The browser tests put a malicious SVG (a script, an
`onload`, a `foreignObject` with a frame, an image of another host) as an asset and check that nothing of it runs and
that the page asks no other host, in the app and in the web variant (Chrome, Firefox, WebKit). The web variant reads
the file from the chosen folder, part by part by its exact name, with the same checks and limits.

## Recordings of an item (`GET /api/tasks/media`)

The videos and sounds below `assets/` of an item, behind a session like every data route (in the security matrix). A
paired phone gets none of an item (`403 not_for_devices` from the handler), only those a report links to (below). The query, the folder and the checks before
and after every link is followed are those of the images above (`file_request`, `container_file`, `own_file`); only the
kinds differ (`assets::media_type`, the endings an upload may have), so neither route hands on a file of the other.
The answer has the media type of the ending, `nosniff`, the seal of an image and `no-store`.

A recording has no limit of size, an answer has: at most 4 MiB (`MAX_PART_BYTES`), read into memory and sent, whatever
the `Range` asks for. A request without a range (or with one that is not a single range of bytes) is answered only when
the file fits (`413 range_needed`), so no request makes the hub read a video of some GiB. Size, version and bytes come
from one open file; a file cut short while it is read is no answer. The version (`ETag`) is the size and the time of
change, not a digest, which would read the whole file for every part.

**The recordings of a report** (`kind=report`, for a paired phone allowed 2026-12-30, released at `read`). The `id` is
checked like the one of `report`, the `file` like every recording. Which recordings are a report's is the engine's to
say: the hub reads the report (`tasks.report`) and hands on only the target of one of its links to a file (`refs` of
kind `file`), below the `assets/` beside it (`report_files::linked_asset`, then `own_file`); the `assets/` there are of
all reports of the folder, so another file in it is `404 no_media`. For a phone the report must be of a `public` or
`internal` area (else `404 no_media` before the engine is asked) and one `device_cut::report` gives it, with its file in
that area. A phone so learns of a recording only what the text it already reads names; the bytes are given as they are,
whatever is seen or heard in them. Every part is checked anew: an area taken back ends the reading. The chapters stay on
the PC, the engine knows none for a report. Tested in `devices.rs`,
`a_phone_plays_the_recordings_a_report_of_a_released_area_links_to_and_no_other`, and with the engine in
`real_assets.rs`.

**The files a text links to** (`GET /api/tasks/linked_file`, `crate::linked`; for a paired phone allowed by Stefan
2026-12-31, released at `read`). A phone reads in `task` and `path` which files of this machine the text links to
(`linked_files`: the link, the size, the address on GitHub) and may read one of them in parts like a recording. What is
handed on is the target of a link of the text as the phone reads it, and of the label and note of a point; the page names a link, never
a path. It lies, by its words and again once every link of the file system is followed, below the folder of the
checkouts (`REPOS_DIR`) or in a released area of the vault. Never handed on: documents of the vault (`.md`) and its
meetings, contacts, work time, study and decisions, which have routes that cut them; another vault; a repo of the work (by its name or its
remote, `repo_text`); a name of the deny list (logins and keys) and any name that starts with a dot; a file
beside the areas or the repos. What is refused is not listed and is `404 no_file`, whatever the reason. So a link written
into a released text releases that file of any other repo: whoever may write into a released area may do that, and
without a hub that runs on the PC of the person there is none (a hub that runs as a server hands on nothing). Every part is checked
anew. HTML and everything that is text goes out as `text/plain`, what the hub does not know as
`application/octet-stream`, with `nosniff`, the seal of an image and `no-store`. Tested in `linked.rs` and in `devices.rs`,
`a_phone_reads_only_the_files_a_released_text_links_to`.

The address carries no key: as for the images, a request without the session header gets nothing, so an address put
into `<video src>` or opened in a tab shows nothing.

The page plays what it read this way from an address it made itself: its policy names `media-src blob:`
(`GuardRules::with_page_playback`, appkit `SECURITY.md`) and no other source of sound or pictures in motion, no address
of the hub and none of another host. The phone page, `hello` and the routes of data stay without it, and the security
matrix holds the hub to this (`the_page_plays_as_the_subject_says`).

The web variant has no hub to ask: the page finds the file in the chosen folder, part by part by its exact name, after
the same checks of the query, and hands it to the player as the browser holds it. Its policy names `media-src blob:` for
that, and no other source of sound or pictures in motion: a recording plays from bytes the page made an address for
itself, never from a host (`ui/web/pack.test.mjs`, `ui/e2e-web/recordings.spec.ts` counts the requests).

The chapters of the recordings of an item (`GET /api/tasks/chapters?id=<area>/<slug>`, capability `chapters`) are the
document of the engine, passed on as it wrote it: the route reads no file itself, takes nothing but an id of the form
`<area>/<slug>` (`400 bad_id` before the engine is asked) and is, like `media`, in the security matrix and not released
for a paired phone (guard and handler, `403 not_for_devices`). A title of a chapter is untrusted text; the page draws
it as text.


## An SVG of one's own (the mark before the length in the calendar)

Options › Appearance takes a mark of one's own before the length of a block in the hour grid: a few characters, or an
SVG from a file of at most 8 kB, kept in this browser per vault (`lib/durationMark.svelte.ts`); nothing of it is
written to the vault or sent to the hub. Such an SVG is shown **only as a CSS mask**: a `<span>` whose
`mask-image` is a `blob:` address the page made itself (`img-src 'self' blob:`, set through the CSSOM, which
`style-src 'self'` allows) over `background-color: currentColor`. Only the opacity of the picture counts, so a
multi-coloured SVG is drawn in one colour, the colour of the text (the options say so).

Why not an `<img>` like the images of an item: an `<img>` offers its address to the person ("Open image in new tab",
a middle click, a drag into the address bar). Opened so, a `blob:` SVG is a **document of the page's origin**, and the
policy of the page is **not** handed down to it: measured in Chrome on 2026-12-14, an SVG with an `onload` and an
`<image href="http://127.0.0.1:9/...">` set a global in that tab and asked the other host, in the hub's page
(`http://127.0.0.1:<port>`, policy as a header) and in the web variant (`file://`, policy as `<meta>`; there the
address is `blob:null/...`, an opaque origin). A mask is no element of its own and offers no address: no picture, no
link and no text of the page holds it (it stands only in the style of the span, seen in the developer tools). The
probe specs of that measurement are kept with the task, not as a test: they test the browser, not the page.

The file is taken only if its first element is an `<svg>` in the namespace of SVG (a look at the text: `DOMParser`
is a sink of Trusted Types and the hub's policy allows only Svelte's policy) and the browser's reader of pictures loads
it (an `Image` that never enters the page, at an address freed at once). The mask is shown only after the same check
for its own address; until then, and when the picture does not load, the page's hourglass stands in its place. The
address is made once per vault and freed when another SVG, another vault or no SVG takes its place. The browser tests
(`ui/e2e/duration-mark.spec.ts` under the hub's policy, `ui/e2e-web/duration-mark.spec.ts` in the web variant) choose
an SVG with a `<script>`, an `onload` and an image of another host and check that nothing of it runs, no request
leaves, no picture or link holds a `blob:` address, the policy refuses nothing and axe finds nothing.

## Places in code of a task (`GET /api/tasks/code`, `POST /api/tasks/code_open`)

A data route behind a session. The query names a task id (`valid_task_id`, `400` otherwise, before the engine is asked);
the engine resolves the places of its `code:` (`code_places`: repo, whether the docmap map of the repo names the place,
the addresses on GitHub, never a path of the machine), and the hub adds `open` to each: the map names the place, exactly
one repo tile of that name is on this device, its generated page is there and this is not the work machine. A paired
phone reads the route at `read` (the phone page shows the places read only) for a task of a released area alone
(`device_cut::released_id`, `404` without asking the engine otherwise, as `task`) and never gets `open`
(`hub-testkit/tests/it/devices.rs`, `a_phone_reads_the_places_in_code_of_a_released_area_without_open`); a task entry carries
its `code` to a phone (`device_cut::TASK_FIELDS`), the places themselves name no path of the machine. The document reaches a phone
cut (`device_cut::code_places`): the head without the vault, the id, and of each place only what the page shows.
A released task may name a place in another repo; that place reaches the phone with it, with the repo's GitHub address
and the state of its map (decided 2026-12-01: what a released task names is released with it; the repo's name stands
in the place anyway). The page draws a GitHub address only when it is one of `https://github.com/<owner>/<repo>`
(and `/blob/HEAD/<path>` below it); the engine builds them from `commit-links.json` of the vault or `meta.repo_url` of the
map, which it takes only in that form.

`code_open` takes `{ "id", "place" }` (the place as written) and opens nothing but a place the engine names for that task
and finds in the map (`found`): the folder is the repo tile of that name (two of one name: none), the page is its
generated `index.html` (`appkit_hub::browser::open_index_html`: the fixed file name below the folder, no link out of
it, the link built there; the node only as the fragment `#tab=tree&id=<node>`, at most 128 bytes, encoded). Not for a
phone (`403 not_for_devices`, `hub-testkit/tests/it/devices.rs`), not on the work machine.

## Reports (`GET /api/tasks/reports`, `report`)

Two data routes behind a session. A paired phone (`MOB-02`, released at `read`, for the reader of the phone page) gets
them cut (`device_cut::reports`, `device_cut::report`): the list holds only the reports and reference works of a `public`
or `internal` area, each with its id, area, kind, title and day, no path and no files, and says only that a folder
could not be read (`partial`), not which. One report of another area, or a list asked for such an area, is `404` before
the engine is asked. The search in the texts (`search=`, percent-encoded, one line of at most 200 characters, the only
query value of this route that is decoded) is for the PC: a phone that sends it is refused, because whether a word is in
a text it is only shown cut would tell more than the cut does. The engine's table of references names ids of every area and says of each that it exists: of it a
phone gets the tasks and reports of released areas, nothing else (no file, no rule, no commit). The text is given as it
is, like the text of a task: what somebody wrote there about another area is in it. The files of a report and the rules
stay on the PC, but for the recordings its text links to (`media`, above). Tested in `devices.rs`,
`a_phone_reads_the_reports_of_released_areas_without_the_references_it_may_not_know`.

## Working order (`GET /api/tasks/work_order`)

A data route behind a session, a read. A paired phone (released at `read`, for the list *Working order* of the phone page)
asks for one `public` or `internal` area and the variant, nothing else (`400`); another area is `404` before the engine is
asked. It gets the answer cut (`device_cut::work_order`): of the ordered tasks the id and what decided the place, of a task
that cannot be started the id and the code of the reason. The engine's words of such a task name what it waits for, so they
stay on the PC; `waits_for` keeps the ids of released areas, `hidden` says that there is another. A place whose words hold a
`/` comes without them. `partial` says that a file could not be read, not which. Tested in `devices.rs`,
`a_phone_reads_the_working_order_of_a_released_area_cut`; the way back and the refusal in `real_lists.rs`,
`a_phone_reads_and_answers_decisions_and_moves_a_task_in_the_working_order`.

A phone at `change` may move a task in it (`reorder` of `ops`; allowed 2026-12-27), only with the basis `work_order`, an
`area`, the task and its neighbours (`before`, `after`) of that very area and `if_match` (`device_reorder`): the engine
numbers the tasks of the list it moves in, so nothing of another area, and none of an area group, is written. The order
of the plan stays on the PC. The answer says how many files the move writes (`writes`).

The way back is the `inverse` move of the answer. A phone may not set `order`, and is not given the engine's `restore`
list (one `set` of the old number per written file): the hub keeps that list in memory for the last move of each phone
(`phone_undo.rs`). When the same phone then sends exactly that `inverse`, no dry run, the hub carries the list out
instead, so every file the move wrote gets its old number back. The phone chooses nothing of it: the values are the
engine's, from before its own move; every `set` asks for the version the move left (`if_match`), all are tried as a dry
run first, and a changed file answers `conflict` and leaves all files as they are. The list stays until the phone's next
move, so the same request sent again (a lost answer, a second press) is refused the same way and writes nothing. After a restart of the hub the same
request is the plain `reorder` (the place comes back, the numbers stay). Not atomic against a write that falls between
the dry run and the writes: the files not yet written then keep their numbers and the answer is the refusal.

A refused move says why with `error.details`: `key` (`waits_for`, `after`, `before`, `neighbours`) and, where it is one
task of a released area, `task`; never the engine's text, which may name what the phone may not know.

## Decisions of AI sessions for a phone (`GET /api/tasks/decisions`, `decision_answer`)

Allowed 2026-12-27. A paired phone (route released at `read`) reads the decisions of `public` and `internal` areas, cut
(`device_cut::decisions`): the question, the options and why as the session wrote them, never who made it (`by`), the
machine (`host`), the file or the references; `task` and `follow` only of released areas; the counts over the released
areas alone. Asking for another area is `404`. At `change` it answers one (`decision_answer` of `ops`) with exactly one
of `{"ok": true}`, `{"option": n}` or `{"other": "<text>"}` and `if_match` (`device_choice`). The own words are allowed
since 2026-12-29 (Stefan) and told as `decision_other` in `hello`: not empty once trimmed, at most 2000 characters, no
control character but a line break or a tab; the engine looks at the text once more and refuses a line that would read as
a heading, a checkbox or a fence of the file. No `text` beside an option and no `follow`,
refused by the hub, not only by the page; an option that is not there and an old version are the engine's
`invalid_argument` and `conflict`. An answer that differs from what the session chose leaves a follow-up in the same
way as on the PC (a note on the task it names, else a new task, in the engine's own words). The answer can be picked
again. Tested in `real_lists.rs`, `a_phone_reads_and_answers_decisions_and_moves_a_task_in_the_working_order`, and the
`phone_order_and_decision_ops` tests of `routes.rs`.

## Files of a report (`GET /api/tasks/report_file`, `POST /api/tasks/report_file_reveal`)

The file view of the area Documents. A data route behind a session, not for a paired phone (the guard keeps it from a
device, the handler refuses one again with `403 not_for_devices`, `hub-testkit/tests/it/devices.rs`). The query names the
report (`id`, `valid_report_id`) and a path relative to the vault (`file`, percent-decoded strictly like the file of an
asset, `decoded_file`, then plain parts: no `..`, `.`, empty part, root, drive, colon, backslash or control character);
anything else is `400` before the engine is asked. Which files are a report's is the engine's to say: the hub reads the
report (`tasks.report`) and takes the path only when the report lists it, as a file of the folders beside it
(`report.files`, relative to the report's folder) or as the target of one of its links to a file (`refs` of kind
`file`); every other path is `404 no_file`, so the route reads no file of the vault the engine did not name for that
report (`report_files::belongs`). Once every link is followed (`canonicalize`) the file must still lie in the vault.

What is handed on, by the ending (`report_files::shape`): a picture (`png`, `jpg`, `jpeg`, `webp`, `gif`, `bmp`, `svg`)
with its media type up to 20 MB (an SVG 2 MB), a PDF as `application/pdf` up to 20 MB, an HTML file whole as
`text/plain` up to 5 MB, every other file as `text/plain` and only its first 512 kB, cut at the end of a character, with
`X-Truncated: 1`. Over a limit: `413 too_large`. Every answer is sealed like an asset (`nosniff`, `default-src 'none';
style-src 'unsafe-inline'; sandbox`, `no-store`, `Content-Disposition: inline` with a name the hub makes): the hub never
serves a page of the vault as a page.

The page reads the file with the session and shows it with the file view of appkit-ui, which sets every text as text
(runs of `highlight`, no HTML string; a `<script>` of a file stays characters). A picture is a `blob:` of the page drawn
as `<img>`. A PDF and an HTML file are never drawn in the page: the page offers a link to a `blob:` of its own in a new
tab (`noopener`), the PDF as it is, the HTML behind a first line of its own, `<meta http-equiv="Content-Security-Policy"
content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">`: a
`blob:` document lives in the page's origin, so the file must not run script there, and with that policy before its
first byte it runs none and fetches nothing. Chrome passes the page's own CSP on to a `blob:` of it as well, so a script
there is blocked twice; the line is the wall that holds where a browser does not (the browser test reads the first line
of the blob back, opens the tab and checks that its script did not run).
The addresses are given back when the view goes. The web variant answers the same route from the folder handle
(`ui/src/web/hub.ts`, the same membership and limits, `ui/web/hub-report-file.test.mjs`).

`report_file_reveal` takes `{ "id", "file" }` (the same checks, the same membership) and shows the folder of that file in
the file manager (the opener of appkit, no shell); the page names no folder. The web variant has no such route.

## Learning paths (`GET /api/tasks/paths`, `path`)

Two data routes, each behind a session (in the security matrix). The query is plain (`parse_query`): an area name for
`paths`, an id `<area>/<slug>` for `path`; anything else is `400` before the engine is asked. Both pass the engine's
documents on to the PC as they are, asked each time (not held: a path changed by `node_set` must not come back as it
was). A paired phone (`MOB-02`, released at `read`) gets them cut field by field (`device_cut::paths`,
`device_cut::path`): only paths of a released area (`path` of another area is `404` before the engine is asked);
without the other areas a path names (`areas`, `target`; its `project` only when released), its file and folder (`file`, `folder`, `assets`,
`cover`, an icon or a badge that is a file, the image of a point), the line numbers and the faults of the file as text
(`problems`, `tree_problems`; the list says only `partial`); a point's `link` only as `http://` or `https://`, the task a
point was promoted to only when its area is released. What a path builds on (`requires`, `waiting_on`,
`requires_cycles`, `done_projects`) names a path or project only of a released area: another requirement keeps its
`kind`, `gate` and `met` without its id (`hidden` when it is a path or project of an area not released), a wait on one
is `{ "hidden": true }` (counted, unnamed), a cycle or a finished project with an id not released is left out. The writes are `node_set`, `promote` and `unpromote` of `ops`; a
phone may only tick a point (`node_set` with `state`, `reason` and the `ack` of a point under `{safety}` it confirmed,
and the `result` of an exercise point as text, which the engine writes as the `Ergebnis` of the point's block and
nothing else of its note, at the level `change`; no note, no XP,
`device_op_level`, `device_op_fields`), the others are refused to it. The page draws a label, a reason and a note as text, never as markup; it opens a link of a point
only when it is `http://` or `https://`, in a new tab without a referrer (`rel="noopener noreferrer"`,
`referrerpolicy="no-referrer"`).

## Milestones (`GET /api/tasks/milestone`)

One data route behind a session (in the security matrix), the id `<area>/<slug>` plain (`path_id`); anything else is
`400` before the engine is asked. The PC gets the engine's `tasks.milestone` as it is. A paired phone (`MOB-02`,
released at `read`: it opens the milestone its notice `milestone` names) gets it cut (`device_cut::milestone`): only a
milestone of a released area (another is `404` before the engine is asked), its head field by field without the ids it
names as written (`includes`), its file and folder and the faults of its file as text; a member by name only when it is
a task, plan, project, path or meeting of a released area, any other `{ "hidden": true }` with its state; its
`## Verlauf` (the engine writes `opened again: <id> is open` there) and the overlaps (they may name members of other
areas) stay on the PC: the field `history` is not passed, and the section is cut out of `body` too. The notice `milestone` (Web Push)
carries only its kind and the milestone's id, and goes out only for a released area (`server::push`; the area is the
first part of the id, never an `area` field beside it, as for a decision).

## The list of the milestones (`GET /api/tasks/milestones`)

A data route behind a session: every milestone of the vault, or of the area the query names (`area`, a folder name,
`400` otherwise, before the engine is asked), each with its progress (`tasks.milestones`, capability `milestones`). The
document is passed on as the engine wrote it and asked each time. Not for a paired phone: an entry names its members as
the file writes them (`includes`, ids of any area), the route is not one of its routes, and the handler refuses a device
again with `403 not_for_devices` (`hub-testkit/tests/it/devices.rs`, `the_pc_reads_the_milestones_and_a_phone_does_not`).
A phone keeps the one milestone its notice names, cut (`milestone`, above). The page draws every title and summary as
text.

## How a plan grew (`GET /api/tasks/plan_history`)

A data route behind a session: the tasks and the finished tasks of one plan, day by day (`tasks.plan_history`, capability
`plan_history`), which the Plan view draws. The query names a plan id (`valid_task_id`, `400` otherwise, before the
engine is asked); the document is passed on as the engine wrote it. The engine reads the git history of the vault
for it (`git log`, `git cat-file`, never a write), with no word of the request on a command line. It takes up to
seconds and so runs beside the queue as a process of its own, ended when the page no longer waits. Not for a paired
phone: not one of its routes, and the handler refuses a device again with `403 not_for_devices`
(`hub-testkit/tests/it/devices.rs`).

## The learning tree of a task (`GET /api/tasks/task_tree`)

A data route behind a session: the tree of the section `## Lernpunkte` of an open task (`tasks.task_tree`, capability
`task_tree`), which the detail of a task shows. The query names a task id (`valid_task_id`, `400` otherwise, before the
engine is asked); the document is passed on as the engine wrote it, asked each time, and carries the `etag` of the task
file for the writes of `ops`. Not for a paired phone: the route is not one of its routes, and the handler refuses a
device again with `403 not_for_devices` (`hub-testkit/tests/it/devices.rs`, `a_route_not_released_for_devices_refuses_a_phone_in_its_handler_too`),
because the phone page does not show the tree of a task. The page draws every label, reason and note as text, a link only
as `http://` or `https://` in a new tab without a referrer, as in the view of the learning paths.

The engine now takes an open task as the `id` of `node_set` when no path has that id, so a point in the tree of a task is
ticked, given a reason or a note, promoted and taken back like one of a path (the reads and writes of the page go through
`task_tree` and `ops`). For a phone that is a new effect of a right it has: it may send `node_set` with a state and a
reason for an id of a released area (`device_refusal`, as for a path), and the engine now writes that into the tree of a
task of that area as well, where before it refused the id. The phone page offers it for paths only and reads no tree of
a task; the area and the level (`change`) are those it has anyway, and no note and no XP are among its fields.

## The reads of the tab Lernpläne (`learn_next`, `learn_notes`, `learn_evidence`, `learn_questions`, `learn_history`, `competences`)

Six data routes, each behind a session (in the security matrix). A paired phone has three of them, `learn_next`,
`learn_history` and (since 2026-12-30) `learn_questions` (released at `read`, for its page Lernen); the other three refuse it before a handler runs. For a phone
the hub asks the engine for the series and for the questions of the released areas alone (`areas`: the released ones of the areas the hub
holds, narrowed to the `area` asked for; an area that is not released, or none known, is an empty list and asks for no
path), so the sums, the learning days and the streak of the series are the engine's over what the phone may know,
never computed in the hub. `learn_next` takes no `areas` (its figures are per path, nothing is summed): it is asked as
the phone asked and cut; an `area` asked that is not released answers no path without asking the engine. The answers are cut field by field (`device_cut::learn_next`, `device_cut::learn_history`, `device_cut::learn_questions`): only paths of a
released area; no project a path serves (it may be of another area), no icon that is a file, no line number, a point's
`link` only as `http://` or `https://`, the task it was promoted to only when its area is released, and which areas or
lines of the series could not be read only as `partial`. The query is plain (`parse_query`): an area name, a path or competence id
`<area>/<slug>`, a word of a fixed list (`machine`, `kind`, `step`), a whole number in range (`n` 1..20, `limit`
1..500), a day `YYYY-MM-DD`, a flag `1`; anything else is `400` before the engine is asked (`server/learn.rs`, the web
variant `ui/src/web/learnQuery.ts` with the same rules). The one free text, the search of `learn_notes`, is `q` escaped
as `encodeURIComponent` writes it (as for the search of the tasks), at most 200 bytes, no control character; the
engine searches with it as a plain part of a text, never as a pattern. The documents go to the PC as the engine wrote
them; their labels, notes and texts are untrusted and drawn as text or through the kit's Markdown reader, an image only
as an image, a link only `http://` or `https://`. `paths?levels=1` adds the levels of each path; a phone's cut
(`device_cut::paths`) keeps only its listed fields, so it never sees them.

The answer to a question of a self check is the operation `question_answer` (`id`, `key`, `known`) through `ops`. It
writes the series of the answers in the vault, never the path. What the person types as their own answer stays in the
page and is sent nowhere.

**The question cards of a phone** (allowed by Stefan 2026-12-30). `learn_questions` gives a phone, of each question of a
path of a released area, `path`, `area`, `title`, `path_done`, `index`, `key`, `text`, `answer` (what the author wrote
below the question, also part of the path's text the phone is given), `state`, `answered`, `known`, `streak` and `due`; of
each such path `path`, `area`, `title`, `path_done`, `total`, `due`, `new` and `next_due`; beside them `today`,
`truncated` and `partial`. An entry whose `path` and `area` do not agree is left out; the count over all (`total`), the
names in `incomplete`, `rev`, `digest` and `vault` stay on the PC. A question about a path or an area that is not
released, whether it is there or not, is answered like one about a path without questions. At `change` a phone sends
`question_answer` with exactly `id` (of a released area, else `404`), `key` (16 hex digits) and `known` (true or false),
all three (`device_question`); any other field, so also the words a person typed, is `403 not_for_devices`. Its result
carries `question` with `key`, `text`, `state`, `answered`, `known`, `streak` and `due`, for this operation and a released
path only (`device_cut::result_in`), not the file it was written to. Adding or taking out questions
(`path_questions`) stays on the PC. Tested in `devices.rs`
(`a_phone_reads_the_questions_of_released_areas_and_answers_one`), `device_cut.rs` and `routes.rs`.

## The ranges of the fields (`GET /api/tasks/enums`)

A read without parameters (a query is `400`), a session needed. The hub asks the engine `hello` and passes on only its
`enums` (status, kind, prio, value, effort, actor, category, severity) as `{ "kind": "hub.enums", "enums": ... }`: no
version, vault or limit of the rest of the hello. An engine whose hello has no `enums` is a `502 engine_failed`, no engine
a `503`. The page reads the answer as data: a field that is not a short list of short words (or small whole numbers) keeps
the default of `ui/src/lib/fields.ts`, and the placeholder `<n>d` of the effort is not offered as a size.

## Search in the text of the tasks

The engine alone reads task files, so the texts come from it: the verb
`bodies` of `tasks-export/1` hands over `{ id, etag, body }` of the open
tasks (a body cut at 256 KiB and flagged, a page cut at 2 MiB). The hub keeps
them in memory and searches them there; it opens no file and parses no
frontmatter. `GET /api/tasks/search?q=<escaped>&limit=<1..50>` needs a
session like every data route. The query is escaped text (`%XX` of UTF-8;
control characters, more than 200 characters or 8 words, and less than 2
characters are `400`), every word must be in a text, a text with the words
in a row ranks first. A hit carries the id, a score and a piece of the text
of at most 160 characters with the places of the words (in UTF-16 units),
control characters in the piece are blanks. The interface draws the piece as
text with `mark` elements; nothing of it is HTML.

The index is built a moment after the hub starts and follows the changes the
store reports (the ids that changed are asked for again; a big change builds
it anew). While there is none, `status` says `building`. It is memory only
and not written anywhere.

The meetings are searched the same way (`meetings` of the answer, with an engine of the capability `meeting_bodies`): the
engine hands over their text and names the transcript of each, and the hub reads that one file itself by the rules of
`GET meeting/transcript` (directly below the meeting's own `assets/transcripts/`, no link out of it, `.vtt`, `.srt`,
`.txt` or `.md`, at most 4 MiB). These texts are read when a search asks for them and the vault or a transcript changed
since, 32 MiB of them at most. A paired phone has no search (`not_for_devices`), so no word of a transcript reaches one.

The index holds the text of every area, as the list does;
what leaves the machine is decided by the data classes (nothing does).

## The usage count

To answer whether the interface is used, the hub keeps `usage.json` next to
`config.json`: per day (UTC) the number of visits and the minutes an event
stream was open (a tab that stays open counts again each time its window
gets the focus back after a pause of ten minutes). No task, area, title,
token or time of day is in it, and it is never sent anywhere; `tasks-hub usage` prints it and deleting the file
resets it. `tasks-hub open` passes the browser only the hub's own
link (`http://127.0.0.1:<port>/#pair=<hex>`, checked) and nothing else.

## What this does not protect against

* **Another process of the same user.** It can read `control.secret`, or
  bind the port while the hub is not running (rule T2). The server cannot
  tell that process from `tasks-hub link`. Mitigations that exist: the
  secret is only sent to a process that reports the instance id of
  `hub.json`, tokens are per run, and the port is fixed so the origin is
  stable.
* **A local program that wants to be a nuisance.** The limits protect the
  hub, not its availability: a program on the machine can use up the budget
  of pairing attempts or of mutations for a while and so keep you from
  pairing. It gains no access by that.
* **An administrator**, who can take ownership of the file.
* **The terminal and the browser history.** The pairing link lives in the
  URL fragment; it ends up in the terminal that ran `tasks-hub link` and in
  the browser's history. That is why the code is single use and lives 60 s.
* **A page script in the app's own origin.** A script in the page would own
  the session (the token is in `sessionStorage`). The policy above and the
  absence of any HTML sink are the answer; a compromised npm package in the
  bundle is not stopped by them. That is what the age rule of seven days,
  the lockfile and the short list of dependencies are for.
* **Untrusted task files.** The data routes return titles and bodies as the
  engine read them. The interface shows them as text only; a client that
  renders them as HTML is on its own. Data classes (`areas.json`) decide
  what may leave the hub or reach the client cache; the local interface
  shows every area, as it is the same person's data.
* **Writes cut short.** A write that ends without an answer is reported as
  an unknown outcome. The hub kills only the engine process on a time-out,
  not the processes it started.

## What an engine process gets

The engine runs with an empty environment plus a short list: `PATH`,
`PATHEXT`, `REPOS_DIR`, `SystemRoot`, `windir`, `TEMP`, `TMP`, `TMPDIR`,
`HOME`, `USERPROFILE`, and the three engine switches the hub sets from its
own settings (`TASKS_VAULT`, `LIB_NVIM_DIR`, `TASKS_EXTRA_AREAS`). Every
other `TASKS_*` switch is left out. The request goes in on stdin as printable
ASCII; nothing the user typed is put on a command line.

### The persistent engine process

By default one `nvim -l scripts/tasks-host.lua` stays up and answers the
questions as lines (`<id>\t<method>\t<params>`, answered by
`<id>\t<document>`). It gets the same environment as above, the same
ASCII-only request and the same limits. What differs:

* a host that cannot start, does not say `ready`, or fails three times in a
  row is left alone for five minutes and the questions go the one-process
  way again;
* a **read** that loses its host is asked again by a process; a **write**
  that was sent and not answered is an unknown outcome, never asked again;
* a question that does not come back in time kills the host (and is a
  time-out, or for a write an unknown outcome);
* a host keeps the Lua code it loaded: when a `.lua` file of the engine or
  of lib.nvim changes (a `git pull`), the host is replaced before the next
  question, so the hub never runs half old and half new code;
* the host ends when its stdin ends, so a hub that is killed leaves no
  engine process behind;
* the answer of a question is checked against its id, so a late line can
  never be taken for the answer of another question.

`TASKS_HUB_ENGINE=process` turns the host off.

## Dependencies

The tree is small (about 70 crates, of which the file watcher and its
platform backends are about twenty) and its policy is in the repository:

* `Cargo.lock` is committed and every build uses `--locked`.
* The one decoder of files from a vault is `image` (PNG, JPEG, WebP; the previews of meetings), with its limits on
  size and memory set by the hub; `ical` is a dependency of the tests only (it reads the invitations back).
* Mail goes out through `lettre` (decision 2026-12-07: a maintained SMTP client rather than one of our own), without
  its defaults: SMTP, its message builder and rustls with webpki-roots and ring, which the hub already has (no
  native-tls, no `hostname`, no pool). It brings `email-encoding`, `quoted_printable` (0BSD, allowed for it in
  `deny.toml`), `nom`, `email_address` and `async-trait`. The keyring is appkit's `appkit-keyring` (`keyring-core` and
  the store of the platform). The tests' fake mail server uses `tokio-rustls` and `base64`, versions already in the
  lock, and a certificate of its own in `crates/tasks-hub/tests/fixtures/smtp-tls` (a CA and `localhost`, trusted by
  the tests only, never by a hub).
* `deny.toml` allows a short list of licenses, crates.io and one git source
  (appkit), no wildcard versions; `cargo audit` and `cargo deny check` run
  in CI. Unmaintained crates are errors in the whole tree, the dependencies
  that come with appkit included.
* appkit is taken by a tag; `Cargo.lock` pins the commit, and a tag that was
  moved later is caught by `tools/check-appkit-pin.py` (also run in CI): the
  pinned commit must be the one the tag names now. The page's `appkit-ui`
  (the folder `ui-kit` of the same repository, pinned by `ui/pnpm-lock.yaml`)
  must name the same tag and commit; a `link:` to a checkout fails the check.
* A version that is younger than seven days is not taken
  (`tools/check-lock-age.py`, also run in CI; a `429` or `503` of crates.io
  is waited out and asked again, known publication dates are kept in
  `target/lock-age-cache.json` of the workspace, on a runner in
  `$RUNNER_WORKSPACE` beside the checkout, or `$LOCK_AGE_CACHE`, never
  `~/.cache`, which every job on a self-hosted runner could write). Cargo has no setting for
  this. A newer version is taken with `cargo update -p <crate> --precise
  <version>` once it is old enough, in a commit of its own with a look at
  the lockfile diff.

## Reporting

This is a personal project. Open an issue without details, or mail the
maintainer.

## Text snapshots of the test sheets (`GET /api/tasks/sheet_snap`)

The acceptance view shows the snapshots a test-sheet block of a live-check task names. They lie in the plugin
checkouts (`REPOS_DIR` of the hub's environment, never a setting of the page), not in the vault. The page sends the name
the block holds, `<repo>/TESTS/__snapshots__/<path>.snap`; the hub resolves it under `REPOS_DIR` and answers its text
(`snapshots::read_snapshot`). The route reads nothing else: the name is plain components only (no `..`, no drive, no
backslash, no hidden part), the first part is a plain repository name, the next two are exactly `TESTS/__snapshots__`,
the file ends in `.snap`, is a plain file (no link) that stays inside the checkouts after the path is resolved, and is at
most 256 KiB. A hub without `REPOS_DIR` answers 404. The specs name each refusal (`snapshots.rs`, `open_file.rs`).
