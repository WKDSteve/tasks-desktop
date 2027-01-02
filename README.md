![tasks-desktop](assets/icons/tasks-desktop/png/tasks-desktop-128.png)

# tasks-desktop

[![wkd](https://img.shields.io/badge/wkd-family-c6ff3d)](https://wkdsteve.github.io/wkd/apps/tasks-desktop/)

A local web UI and desktop app for [tasks.nvim](https://github.com/WKDSteve/tasks.nvim):
see the vault at a glance, create and move tasks, plans and a dashboard,
in the browser first and later as a small native app.

**Status: in use, no versioned release yet.** The hub reads and writes the
vault through the engine (create, set fields, finish, move), searches the text
of the tasks, tells open pages when the vault changed, runs in the background
with an optional login entry and serves the interface to the browser and to a
phone (`/m/`). The same interface runs without any install as one HTML file
([tasks-web](https://github.com/WKDSteve/tasks-web)). The published build has no
window of its own: the app is the hub program and your browser (a
[window shell](#the-window-of-its-own-cratestasks-app) is built from source). The newest green `main` is the
[rolling build](#the-rolling-build-the-newest-main-one-click) (pre-release
`latest`); a release `vX.Y.Z` has not been published.

> **Run `install`, `start` and `autostart` in a normal terminal.** A packaged
> app (the Claude desktop app is an MSIX) and its child processes get what
> they write below `AppData`, and into the registry, redirected into the app's
> private store: the program, the settings and the login entry would exist for
> that app and be missing for you. The commands say so when they notice it.

## Principles

- **The engine is the only writer.** The hub never parses or formats
  frontmatter; it talks to tasks.nvim through the versioned documents
  `tasks-export/1` (read) and `tasks-ops/1` (write). Who reads, writes and
  commits the vault: [docs/diagrams/vault-flow.mmd](docs/diagrams/vault-flow.mmd). (The one step beside it: the hub
  brings in commits of the vault's git server, see [The vault follows its server](#the-vault-follows-its-server).)
- **Loopback only, token always.** Host and Origin are checked, there is no
  data endpoint without a session. See [docs/SECURITY.md](docs/SECURITY.md).
- **No console window, nothing left behind.** Every program the hub starts is a child bound to it, a program of
  somebody else started visibly, or a link the system opens; the list is in [docs/PROCESSES.md](docs/PROCESSES.md).
- **Data classes fail closed.** An area without an entry in the per-device
  `areas.json` is treated as not released.
- tasks.nvim stays a pure Lua plugin. This repository holds the hub, the UI
  and the native shell.

## Use

`install` (every way: the downloaded program, `scripts\build-install.ps1`, a double click that installs) makes the program a
command named after the app, `tasks-desktop`, in every new terminal (PowerShell, cmd, Git Bash): a starter in
`%LOCALAPPDATA%\appkit-family\bin`, which goes on the PATH of your user once; `uninstall` takes it away. It is the same
program as `tasks-hub` below, so every command works under both names.

```
tasks-desktop                 start the hub when it does not run, and open the page
tasks-desktop open            the same: open the page, starting the hub first when needed
tasks-desktop start [--open]  run the hub in the background
tasks-desktop stop | quit     end it
tasks-desktop restart         stop, then start
tasks-desktop status [--json] does it run (process, port, version)? exit code 0 yes, 1 no
tasks-desktop link            print a one-time pairing link (for a phone, a tunnel or a script)
tasks-desktop logs [-f]       the end of the log of the hub in the background
tasks-desktop paths           where the program, the settings and the log are
tasks-desktop help [<cmd>]    all commands, or one
tasks-desktop completions <shell>  tab completion script for powershell or bash
```

Tab completion: put `tasks-desktop completions powershell | Out-String | Invoke-Expression` in your PowerShell profile (`$PROFILE`),
or `source <(tasks-desktop completions bash)` in `~/.bashrc`.

These are the commands of every hub app of the family (`hub-desktop`, `rules-desktop`, `testing-desktop`). Exit codes:
0 done, 1 failed, 2 wrong arguments. `open` printed the pairing link in earlier versions; that is `link` now, and
`open --launch` still works and does what `open` does. The commands of tasks-desktop itself:

```
tasks-hub setup                       ask the questions of the first start (vault, installation),
                                      then start the hub and open the page
tasks-hub serve [--port 1024-65535]   run the hub until Ctrl-C
tasks-hub start [--open]               run the hub in the background (no window; log: hub.log
                                      in the config folder); --open also opens the browser.
                                      It ends itself 10 minutes after the last page closed
                                      (see "A hub in the background ends itself")
tasks-hub stop                        stop the hub that runs in the background
tasks-hub autostart on|off|status     start the hub with your login, also in Options > Behaviour ... of the page and the tile
                                      of hub-desktop; all three show the same: while hub-desktop starts with your
                                      login it starts the hub (start_with_hub), otherwise the hub's own entry
                                      (Windows: a link in the Startup folder; Linux: autostart entry; macOS: launch agent)
tasks-hub install [--autostart] [--shortcut] [--open] [--no-path]
                                      copy the program to a fixed place (Windows:
                                      %LOCALAPPDATA%\tasks-desktop\bin; elsewhere:
                                      tasks-desktop/bin in $XDG_DATA_HOME or ~/.local/share),
                                      so a build in the repository does not fight the running hub
                                      for the file; --autostart and --shortcut register that copy
                                      (Windows: Startup-folder link, registry and desktop link; Linux: an autostart
                                      entry and a launcher; macOS: a launch agent). Build with
                                      `cargo build --release` first (about 3.9 MB: full LTO,
                                      stripped).
tasks-hub uninstall [--purge-settings] stop the hub, take away the login entry and the link;
                                      --purge-settings also removes the settings (never the
                                      vault); the program file is left for scripts/uninstall.*
                                      (it acts on the installation of this user, whichever copy
                                      of the program you run it from: a build in target/ included)
tasks-hub open --phone [--no-window]  a pairing link for a phone through Tailscale Serve, as a QR code
tasks-hub open --intent               the page in the browser at "Paste an intent" (another app handed one over)
tasks-hub open --task <area/slug>     the page in the browser at that task
tasks-hub usage [--days=14]           on how many of the last days the interface was opened
tasks-hub devices [revoke <id> | level <id> read|create|change|trigger]
                                      the paired phones: list, revoke, set what one may do
tasks-hub phone export <file>         what a paired phone is given, as a read-only file
tasks-hub phone mirror                bring a repository of its own to the released areas, for a phone
                                      that reads them while this PC is off
tasks-hub time export [<file.ics>] [--calendar=work|study|meetings|tasks] [--titles=busy|full]
                                      write one calendar as a file another program subscribes to
tasks-hub testing link <link> | unlink
                                      pair this hub with the testing hub, or forget the pairing
tasks-hub areas propose [--private=a,b] [--write] | check
                                      propose a data class for every area, or list areas without one
```

## In the browser, without installing

For a machine where no program may be installed: the page runs alone in Chrome or Edge (in Firefox and Safari read only) from one HTML file,
`tasks.html`, with the tasks.nvim engine inside it. There is no hub and no server. The page makes no network request unless
you choose *GitHub …* (below); its CSP lets it reach `https://api.github.com` and nothing else.

1. Get the file: `git clone` (later `git pull`) of the public repository
   [tasks-web](https://github.com/WKDSteve/tasks-web), which is built again after each green CI run of `main` that changes the page; compare `Get-FileHash tasks.html` with `SHA256SUMS`. The start
   script below, run by hand, pulls and checks the sums before it opens the page (`start-tasks.cmd /update` does only
   that; the shortcut it makes starts the browser alone and updates nothing), and Options >
   "Update the page ..." in the page names its build (ref, commit, day) and gives the lines to copy; the page itself
   fetches nothing.
2. Open `file:///<path>/tasks-web/tasks.html` in Chrome, or run `start-tasks.cmd` there (it finds Chrome, `/app` for a
   window of its own, `/shortcut` for a shortcut on the desktop and in the Start menu). Without the script: Options >
   "Create a shortcut ..." in the page gives the line for Windows' "New > Shortcut" (Chrome as a window of its own, or
   the plain address); Chrome saves no downloaded `.lnk` or `.url`, so the page offers none.
3. Press "Choose folder ..." and pick the vault folder (or *GitHub …*, see below). The page reads the `*.md` files, `areas.json`,
   `area-groups.json` and `tasks-vault.json` into memory (`.git` and hidden folders are skipped); of the files below an
   `assets/` folder (the attachments of a task, a meeting, an entry of a list) it notes only the name, size and time,
   never the content, except the boards of the drawing surface. A folder with no area
   (the folder above the vault, or one area) is refused with a notice that names a folder inside it that looks like the
   vault, instead of an empty vault. With more than 1500 files of finished tasks (the `Backlog/` of the areas) the page
   shows the open ones first and reads the whole vault behind that, into a second engine: a message says so, figures and
   history are complete once it says "Everything is read.", and a change made before that waits for it. After a restart of Chrome, press "Allow
   access" once for the folder used last. Project > "Open another vault ..." goes back to this first screen, where
   another folder is chosen or one is forgotten (taken off the list).
4. Switching vaults: the menu Project lists the vault folders used before (five at most, by folder name), the one read
   now marked, at the same place and with the same words as the Vaults part of the app. One click reads another: the
   page loads again with that folder, in the filter, order and view it was left with (those are kept per vault; the
   language, the theme and the columns are the same in every vault; what the page kept before the update goes to the
   first vault opened after it). After a restart of Chrome the click on a vault
   asks Chrome once for access to its folder. The page still reads one folder at a time.
5. Changes made on disk (Neovim, git, agents) show up when the tab gets focus, or within 30 seconds; a big vault (as
   above) is read again into a second engine, so the page stays usable and shows the change some tens of seconds later.
   Writing from the
   page (create, set a field, done, move) compares each file with what was read and writes nothing on a conflict.
   Attachments work as in the app: a file, a picture (also pasted with Ctrl+V in the area Lists), a board, a recording;
   finishing or moving a folder task, or making an entry of a list a task, moves its attachments in the folder (the
   browser's own move, so the bytes are never copied through the page).

Which browser does what (the page checks the browser itself and says so on the first screen):

| Browser | Folder | Reading | Writing | Remembers the folder | Sees changes on disk | Other calendars |
| --- | --- | --- | --- | --- | --- | --- |
| Chrome, Edge (Baseline widely available) | picker (`showDirectoryPicker`) | yes | yes | yes, "Allow access" after a restart | yes, on focus and every 30 s | an `.ics` file, chosen once |
| Firefox, Safari (Baseline widely available) | folder input (`webkitdirectory`) | yes | **no**: the page is a view, the status bar says so, a change is refused with the reason | no, choose the folder at every start | no, choose the folder again | no |
| any other | none | no, the page names Chrome and Edge | no | no | no | no |

The oldest browser is the one of Baseline "widely available" (`.mwgrc`, `browserslist` in `ui/package.json`; today Chrome and
Edge 125, Firefox 126, Safari 17.5, and the line moves up with the Baseline), no longer a version named here. That
Firefox and Safari only read has nothing to do with their version: they have no API for a folder to write to
(`showDirectoryPicker`), and that does not change with a newer one.

The table is what CI finds: `ui/e2e-web/engines.spec.ts` asks the page in each engine for the APIs it needs and the
read only way in (`ui/e2e-web/readonly.spec.ts`) runs in Playwright's Firefox and WebKit as they are. Last record
(2026-10-30, Playwright 1.63): Chrome has the picker; Firefox 155 and WebKit 26.6 have no picker but the folder input,
`DecompressionStream`, `Uint8Array.fromBase64`, IndexedDB and a blob worker with WebAssembly; the Origin Private File
System opens in Firefox and fails in WebKit from `file://` (`UnknownError`), which the page does not need. WebKit on
Windows stands in for Safari; a real Safari on macOS is not tried.

What is missing compared to the app: tray, autostart, notifications, "show in Explorer", "open in editor",
the picture on the clipboard of the hub's machine (paste it instead), several vaults at once. Details of
writing, data classes and limits: the web variant section under "Layout" and `docs/SECURITY.md`.

## Short report (experimental)

Off until switched on (Settings, "More"), then under **Check**: what a range of time held. Commits and tasks are counted,
texts come from `ALL/ROADMAP/kurzberichte/<day>.md` in the vault (`tz: +01:00`, `## 14:00 bis 15:00`). A paired phone
can read it when the PC says so and the phone sees every area. The web variant has no repositories to count in: it
counts from the `Zahlen:` lines of those texts (`commits=3 feat=1 done=2`).

## Install from a release

There are two channels, and both carry an install script that installs exactly their build:

- **A release** (a tag `vX.Y.Z`, published by hand after a draft was tried) holds the program for
  Windows, Linux (x86-64) and macOS (Apple silicon). Windows builds on the maintainer's self-hosted
  runner, Linux and macOS on GitHub-hosted runners (see [docs/RELEASING.md](docs/RELEASING.md)).
- **The rolling build** (the pre-release `latest`) is the newest green commit of `main`, rebuilt
  after every CI run, for the same three systems: for trying what is new, not for anything that matters.

**Windows:** for one user, without administrator rights, in your own terminal (not elevated, not from inside a
program that sandboxes AppData). Download, check, install; nothing runs a script from the internet. The repository is
public: the download needs no GitHub login and no token.

1. Download the program and `SHA256SUMS` in the browser: on the
   [rolling build](https://github.com/WKDSteve/tasks-desktop/releases/tag/latest) `tasks-hub-windows-x86_64.exe`,
   in a [release](https://github.com/WKDSteve/tasks-desktop/releases) `tasks-hub-<version>-x86_64-pc-windows-msvc.zip`
   (the browser marks both as coming from the internet, so Windows checks them as any download).
2. Check it in a PowerShell session in the download folder (`$f` is the file you downloaded; a wrong or missing
   checksum says WRONG):

   ```powershell
   $f = 'tasks-hub-windows-x86_64.exe'; if ((Get-Content .\SHA256SUMS) -match "^$((Get-FileHash .\$f).Hash)\s+\*?$f$") { 'checksum ok' } else { 'checksum WRONG: delete the file' }
   ```

3. Install it from there: `& .\tasks-hub-windows-x86_64.exe install` (a release: unpack the zip in the Explorer,
   then `& .\tasks-hub.exe install`); `install --shortcut` adds a link on the desktop.

On **Linux and macOS**, for the current user, without root:

```
# the rolling build
curl -fsSL https://github.com/WKDSteve/tasks-desktop/releases/download/latest/install.sh | sh

# a release: the same with the tag in place of latest, e.g. .../releases/download/v0.1.0/install.sh
```

The script takes the archive of your system (`tasks-hub-x86_64-unknown-linux-gnu.tar.gz` or
`tasks-hub-aarch64-apple-darwin.tar.gz`, with `X.Y.Z-` after `tasks-hub-` in a release), checks it against
`SHA256SUMS` and runs `tasks-hub install`; `uninstall.sh` of the same page removes it again. Linux is built on
x86-64 (ubuntu 22.04); the CI builds, installs and uninstalls the macOS build, but it has not
been started on a real Mac. Like the Windows program, these carry their engine (Neovim 0.12, cut down, with `tasks.nvim`
and `lib.nvim`): no Neovim and no checkouts are needed, and what you set by hand (`TASKS_ENGINE_DIR`, `LIB_NVIM_DIR`, the
settings file) still goes first.

`tasks-hub install` copies the program to its place in one step and brings a running hub back. It ends with the whole
call that starts it (`start it: "...\bin\tasks-hub.exe" start --open`) and says whether that folder is on `PATH`
(that folder is not added to it; the command `tasks-desktop` is what `install` puts on the `PATH`, see [Use](#use); the Start menu entry starts it too). The installation that is there is found and
replaced, never a second one beside it: to update, download the newer program and install it the same way. The Options
menu of the page registers the hub with your login, if you want that. With the GitHub CLI, check the attestation of
the file too: `gh attestation verify <file> -R WKDSteve/tasks-desktop`. Every build also carries the install scripts of
appkit's [release-kit](https://github.com/WKDSteve/appkit/tree/main/release-kit), stamped for this app and the
channel: on Windows they are for build machines (`scripts/test-install.*` try the script of the pinned kit against the
hub in the CI of every commit and in the build of every release), not the way a person installs.

**Or build this checkout and install it** (Rust, Node and the toolchain of [Build](#build)):
the same steps as the rolling build, then `tasks-hub install` of the program built here. Nothing is downloaded but the packages
of the lock files, and a file built on the machine carries no mark for SmartScreen to stop.

```
.\scripts\build-install.ps1 [-BuildOnly] [-InstallArgs '--shortcut']
scripts/build-install.sh [--build-only] [--no-shell] [-- --shortcut]      # Linux/macOS
```

On Linux the script builds the shell ([its window](docs/SHELL.md)) as on Windows, although the rolling build has none for
Linux; that needs the development files of WebKitGTK 4.1 (`libwebkit2gtk-4.1-dev`), `--no-shell` builds the hub alone.
macOS has no shell yet.

```
.\scripts\uninstall.ps1 [-PurgeSettings]
sh scripts/uninstall.sh [--purge-settings]        # Linux/macOS (also on every release page)
```

Uninstalling stops the hub, takes away the login entry and the link, and removes the program. Your
settings stay unless you ask; your vault and your tasks are never touched. If a step fails the
program stays, so that nothing points at a missing file. How a release is made:
[docs/RELEASING.md](docs/RELEASING.md).

The hub keeps one Neovim process as its engine and asks it over a line
protocol (about a fifth of the time of one process per question, measured on
the real vault: a task detail 225 ms instead of 825 ms). If that process is
not there the hub falls back to one process per question by itself;
`TASKS_HUB_ENGINE=process` forces that way.

The hub tries port 17615 first (the port is part of the origin, so it is
fixed). If it is taken the hub starts on a free port and says so; the page
then has another origin.

`tasks-hub link` prints `http://127.0.0.1:PORT/#pair=<code>`. The code is
good once and for 60 seconds.

```
tasks-hub areas propose [--private=a,b] [--write]   a data class for every area (a proposal)
tasks-hub areas check                               fails while an area has no data class
```

Which areas may leave the hub is decided per device in `areas.json` in the
config folder; an area with no entry counts as unclassified and is released
for nothing. `propose --write` writes `areas.proposed.json` next to it; the
hub reads only `areas.json`.

To not decide area by area, `areas.json` may carry `"default": "internal"`
(or `public`, `private`): the class of every area the file does not name.
An entry still wins, so `"secret": {"class": "private"}` stays private. Without
`default` an area with no entry is unclassified. That file (schema 1) is the classes of the vault `main`. When you
read more than one vault, use schema 2, whose keys are `<vault>:<area>` (`"work:lib.nvim": {"class": "private"}`, and
`"vaults": {"work": {"default": "internal"}}`): two vaults may have an area of the same name, and each keeps its own
class; a vault the file does not name has everything unclassified. `tasks-hub areas propose` writes schema 2 as soon as
the vault is not `main` or the file is already schema 2, and keeps what the other vaults decided. See
[docs/SECURITY.md](docs/SECURITY.md).

**A hub on a server** (`TASKS_DESKTOP_SERVER=1`; any value but an empty one switches it on) reads a vault all or nothing:
only when every area of it is `public` or `internal` in the `areas.json` of the server. One area that is `private` or has
no class, and the hub starts without the vault, or refuses to change to it. The areas are looked at again while the
vault is read, so a new area that a pull brings closes it as well, until the area is gone or `areas.json` names it and the
hub is started again. The log of the server names the areas; a page only hears `areas_not_released`.

Nobody sits at the machine of a server, so its hub starts nothing there and takes no path of it: no editor, file manager or
other app, no run of test sheets, no folder dialog, no vault or repo or calendar file by its path, no autostart, no
screenshot from its clipboard, no job to ai-desktop. The page leaves these buttons out. Its vault and repos stand in its
settings; a calendar is read by its link, a file is attached from the browser. Without the variable nothing changes.

### A vault in a synced folder

Keep it offline, without its own `.git`, and write with one hub.

## From another device, over an SSH tunnel

The hub binds loopback only and takes no other `Host`, so nothing about it opens to the network. To use it from another
device, tunnel to it with the **same port on both ends**: the `Host` and the `Origin` have to name that port.

```
ssh user@machine tasks-hub link
ssh -N -L PORT:127.0.0.1:PORT user@machine
```

The first command prints a pairing link for the running hub, with its `PORT`; with the tunnel up, open that link on the
device. The code in the link is for one use, like on the machine itself, and the session is that browser's. A tunnel adds
no rights of its own: whoever can use this local port on the device can reach the pairing page, so do not forward it with
`-g`. A port the device already uses cannot be forwarded: then free it, or set another `port` in the hub's settings.

### The phone page (`/m/`)

On a phone, open the same link with `/m/` in front of the `#` (`http://127.0.0.1:PORT/m/#pair=<code>`): that is
[tasks-mobile](https://github.com/WKDSteve/tasks-mobile), a page made for a phone that can be installed as an app
(Chrome on Android: menu, *Install app*) and that is a share target for links and text from other apps. It lists the
open tasks (starting on *Today*: what the engine would take next, open questions, what is due, the counts), creates
one (with a photo or a voice note if wanted, which become assets of the task once the engine made it), sets a status,
answers open questions and finishes a task after the engine said what that sets off, and shows a task calendar (read
only: the tasks by a date, one list per day, the finished ones of the released areas among them); offline it keeps the last list
(14 days at most) and queues what you create or change until the hub is reached again. It shows and keeps only areas of the class `public` or `internal`. The page is built from the commit
`mobile.lock` pins (`python tools/build-mobile.py`) and embedded in the program; its policy is the desktop page's plus
its manifest, its service worker and the one Trusted Types policy it registers the worker with, and for the voice
note the microphone (`microphone=(self)`, `media-src 'self' blob:`), on `/m/` only; the desktop page keeps the
microphone off (see appkit's SECURITY.md). How to use it on a phone: [docs/USAGE.md of tasks-mobile](https://github.com/WKDSteve/tasks-mobile/blob/main/docs/USAGE.md).
A phone pairs **once**: it keeps a key of its own (made by the page, which cannot be read out of the phone) and signs
in by itself on every start, also after the PC or the hub restarted. The hub keeps the paired phones in `devices.json`
in its settings folder; on the PC:

```
tasks-hub devices                          the paired phones: id, name, level, when paired, when last used
tasks-hub devices revoke <id>              revoke one: its sessions end, it has to pair again
tasks-hub devices hide-private <id>        that phone no longer sees private areas (show-private: again)
tasks-hub phone work-vault on|off <folder> what phones see of a vault of the work (off: only released areas)
tasks-hub devices level <id> read|create|change|trigger
                                           what one may do; its open sessions follow at once
```

A lost phone: revoke it here (and, with a tunnel over Tailscale, remove it from the tailnet).

**Which areas a phone sees.** Every area of the vault, the `private` ones and those without a class too, as the PC
does. `tasks-hub devices hide-private <id>` hides those from one phone (`show-private` shows them again); then it sees
the areas of the class `public` or `internal` only. The page on the PC says this once. What this README and
`docs/SECURITY.md` call a *released area* of a phone is: every area, or `public` and `internal` for a phone they are
hidden from. A hub on a server (`TASKS_DESKTOP_SERVER`), what is shared and pushes still go by the class alone. What a
phone sees it can also keep: its offline copy holds those areas.

A vault of the work (`tricentis` in its folder, its real path or a remote, or a vault git cannot say that of) is
not opened by this: its phones see the released areas only until you open that one vault with
`tasks-hub phone work-vault on <folder> --company-and-customer-data`. No update opens it.

A paired phone reaches only what the phone page asks: the list (`snapshot`,
`areas`, `next`), a task (`task`), what finishing it sets off (`done_preview`), the finished tasks of the released
areas for its task calendar (`finished`, cut and counted after the cut), the writes (`ops`), its photos and
voice notes (`upload`), its own level (`device`: what it may do now, so the page offers only that) and the learning
paths (`paths`, `path`, cut to what is a path's own, with its stage and what it builds on: `requires`, `waiting_on`,
`requires_cycles`, `done_projects` and its project name a path or project only of a released area, any other stays
without its id; a point is ticked with `node_set`), the next learning steps and
the series of the learning figures for its page Lernen and the questions of the self checks (`learn_next`,
`learn_history`, `learn_questions`; the last two asked of the engine for the released areas alone, all cut), the meetings (`meetings`,
`meeting`, cut by the class of their area; a line of the minutes is written with `meeting_capture`), the reports and
reference works of the released areas (`reports`, `report`, `report_named_by` with released documents and tasks
alone, without files, rules, commits and references into another
area; the recordings such a report links to are played, `media` with `kind=report`), the working order of a released area (`work_order`: what a task waits for in another area is said
without its name), the decisions AI sessions made in released areas (`decisions`, without who made them, on which
machine, their file and references) and the milestone a notice names (`milestone`, its released members by name, any other as `hidden` with its state; its `## Verlauf` stays
on the PC). Everything else, the choice of vault among it, answers a phone `403 not_for_devices`.

The hub also cuts what these routes tell a phone (`MOB-02`, the hub cuts, never the phone): only the areas of the
class `public` or `internal` in `areas.json`. A private area, or one without a class, is not there for a phone at
all: not in the list, the areas or the proposals, not even as a name or in the counts; a task of it, its preview of
finishing and every write or upload to it answer `404 not_found`, as a task that does not exist (a new task into such
an area too). A task is given field by field from a fixed list (no file path, no reference to another task outside the
released areas, no problem text); a plan or project only when its own area and every area it holds are released, its
target and project only when the phone may know them. What a write or an upload answers is cut the same way: the
outcome, the ids of released areas, the plans and projects it closed that the phone may know, an error by its code
(not its text, no notes, no files). No document tells the `rev` or `digest` of the whole vault (they move with a
change in a private area too); the snapshot has a `rev` of its own, over what the phone is given. The proposals of
`next` are those of released areas: when the engine's pick over the vault is elsewhere, the hub asks per released area.
The calendar entries stay on the PC, with one exception for the two buttons of the work time: `worktime?date=<day>` gives
a phone the entries of the type `work` of that day in the released areas, their times and nothing else (no title, tag
or note, no sum, no absence or break). `time_add` begins such an entry at the time the phone names (open, or with its end
when both buttons were pressed without a connection), `time_set` ends one; neither writes anything but the times.
The calendars of other programs stay on the PC too, except those the person released (*On paired phones* in the dialog
*Other calendars*, off for every new one): `calendar_released?from=&to=&tz=` gives their events, from yesterday to 14 days
ahead, with the time, the title, the `https` link and the name of the calendar.
The PC gets everything as before. Its level decides what it may write (`MOB-03`):

| Level | The phone may |
|---|---|
| `read` | read the list and the tasks |
| `create` | also create a task, answer an open question and begin work (*Work from now*) |
| `change` | also add a photo or a voice note to a task (`upload`), set a status or a reminder, finish a task, move a task in the working order of its area, answer a decision, say whether a question of a self check was known and end work (*End now*); **a newly paired phone starts here** |
| `trigger` | also ask this hub to run the test sheets of a task on the PC (`testing_start`, see "The test sheets of a task, from the phone" below), each time with the phone's confirmation of that very request; only the PC raises a phone to it |

Of the operations of `ops` a phone sends for tasks only `new`, `answer` (create), `set`, `done`, `reorder`,
`decision_answer` and, for the question cards, `question_answer` (change), and of each only the
fields the phone page sends: `new` an area, a title and a text; `set` only the status and the reminder (`remind`, `remind_at`; with `if_match`); `answer` the
question and the option; `done` its confirmation. `reorder` only in the working order of one released area (`basis`
`work_order`, the task and its neighbours of that area, with `if_match`), never in the order of the plan.
`decision_answer` only "as the session chose", one of the options that are there or an answer in the phone's own words
(2000 characters at most), with `if_match`; never the title of a follow-up. `question_answer` only the path, the key of the
question and `known`; what the person typed as their own answer is no field of it. Any other operation (moving, ordering, plans, views, an image from
the clipboard of the PC, ...) and any other field (a title, a plan or the addresses of a reminder (`remind_to`) through `set`, `force` that breaks a
claim, `by` that acts for someone else, ...) answers it `403 not_for_devices`, at any level.
Below `trigger`, nothing a phone may do starts something on the PC.

**Through Tailscale**, without a tunnel: `tailscale serve --bg 17615` forwards `https://<pc>.<tailnet>.ts.net` to the
hub (which still listens on loopback only). Tell the hub that name before it starts, in its environment:
`TASKS_DESKTOP_TAILNET=<pc>.<tailnet>.ts.net` (a plain host name: lower case, no `https://`; `:<port>` only when Serve
forwards another HTTPS port than 443 to this hub, `tailscale serve --bg --https=8443 17615` and
`<pc>.<tailnet>.ts.net:8443`, so that a second hub of the PC keeps 443; another value
stops the start). The hub then also answers that host, but there only to paired phones: pairing a phone with a key
works there, a plain pairing code does not, and neither does anything of the PC. `tasks-hub link` (with the same
variable set) prints the link for the phone too: `https://<pc>.<tailnet>.ts.net/m/#pair=<code>`.
`tasks-hub open --phone` shows that link as a QR code for the phone's camera: in the terminal, black on white
whatever the theme, and in a terminal also as a picture in a window (the one to scan when the terminal's font leaves
gaps between the lines; `--no-window` leaves it out). The command ends when the code is over, after 60 s, and removes
the page of the picture (`pair-qr.html` in the settings folder).

**Notifications (Web Push).** A paired phone may ask to be told (the phone page offers it; the routes `/api/push/*`
are released for phones at `read`, a session of the PC gets `403 device_required` there). The hub sends Web Push
itself, through the push service of the phone's browser (no account anywhere): `decision` when a task starts to wait
for your decision (once per change into the status, also after it left it and came back), `milestone` when a
milestone is reached (its status turns `done`: the engine reached it when its last member was finished, or you set it;
once per change into the status; the hub asks the engine's `tasks.milestones` for it while a phone is subscribed to
`milestone`, an engine without milestones tells none), and `remind` once a day,
one notice for all reminders (a tap opens *Today*), from 08:00 on when a task has a `remind:` day that has come (that
day or earlier; an open task, or a finished one that keeps a reminder), until its day is moved or taken away. The hour
is a setting of the hub, in `config.json`: `"reminders": { "send_at": "07:30" }` (`HH:MM`, 00:00 to 23:59; another
value stops the start, said plainly); a hub that is off at that hour sends it when it is back the same day. Day and
time are the engine's (`today` and `time` of its `hello`, the clock of this PC); an engine that does not say them
reminds of nothing. A decision carries only its kind and the id of the task, a milestone its kind and its own id
(`GET /api/tasks/milestone?id=` gives it to the phone, cut), a reminder only its kind; all only for
an area of the class `public` or `internal`: for a private or unclassified area nothing goes out at all, and a day
whose reminders are all of such areas sends none. The phone reads the rest over its paired way. The hub keeps its push key
(`push-key.json`, secret), the subscriptions (`push.json`) and what it told (`notices.json`, per vault, so a restart
or a change of vault tells nothing twice) in its settings folder; revoking a phone forgets its subscription. A notice
no push service took (refused or unanswered for every phone) is told again on the next look. What waits for a
decision or a milestone reached while no phone is subscribed is not told later. When a phone subscribes, the hub reads
the vault at once: what it finds at that reading counts as old, also what came in the moment since the subscription,
and every change after it is told. If `notices.json` cannot be written, the hub says so on its
console and still sends; only after a restart might such a notice come twice. While a phone is subscribed, the hub
looks at the vault every 5 minutes even when no page is open.

**Notices at a time (meetings, reminders at a time of day, reminders by mail).** One scheduler sends what is due at a time of its own,
each notice once, by Web Push to a phone that subscribed to its kind and, when the hub has a mail account, by mail to
the addresses the item names:

- `meeting` before a planned meeting (`<area>/MEETINGS/<slug>.md`) begins, at each entry of its `notify`
  (`-15m`, `-2h`, `-1d@18:00`, `-0d@08:00`); a meeting without `notify` gets the default of its vault, `-15m` for a
  meeting with a time, none for an all-day one. A notice the hub missed (the PC was off) is sent late as long as the
  meeting has not begun, else dropped; of several missed ones only the latest goes.
- `meeting_end` once after the end of a meeting that still stands `planned`: "enter the result or finish it?"
  (within 12 hours of the end; none for an all-day meeting).
- `remind` with the id of the task at the time of a task's `remind_at` on its `remind` day (sent late until the end
  of that day). Such a reminder is not a reason for the day's one notice on its own day; from the next day on it is.
- `remind_mail`, by mail only, for a task with a `remind` day and addresses in `remind_to` but no `remind_at`: on its
  day at the hour of the day's notice (`reminders.send_at`, 08:00 when unset), one mail to each address, once per task
  and day (sent late until the end of that day; another `send_at` the same day sends nothing twice). The phones have
  the day's one notice for it. When a mail fails, the tab *Mail account* of the options and the view *Reminders* say so with the
  hub's one line, and the scheduler leaves the account alone for 15 minutes before it tries again (a refused login
  tried every minute could get the account locked); a change of the account or its password tries again at once.
  A mail that did not go out (its address refused, the account resting) comes later the same day; an address that has
  it, or a phone that was told, gets nothing twice.

A `cancelled` or `done` meeting tells nothing; a moved meeting is told at its new time. Times without `tz` are this
PC's; with `tz` (an IANA zone) they are converted, a time the clock skips or shows twice at a change of summer time is
the one after the gap or the first one. A push carries only the kind and the id; a mail says the title, the time (and
the time as written in another zone), the place, the service, the id to open it by and, after the end, the question.
Fail closed by the class of the area: nothing at all for a private or unclassified area; the address to join only for
a `public` area, for an `internal` one only when the settings release it; participants never. What was sent is kept in
`schedule.json` in the settings folder (per vault, never in the vault). The settings, in `config.json`:

```json
"meetings": {
  "notify": ["-15m"],
  "notify_by_vault": { "main": ["-10m", "-1d@18:00"] },
  "after_end": true,
  "internal_links": false,
  "internal_people": false,
  "lang": "de"
}
```

`notify` is the default of every vault (`[]`: none), `notify_by_vault` that of a vault by its name (read at the start
of the hub), `after_end` switches the question after the end, `internal_links` releases the address to join of
`internal` areas for mails (and for a paired phone), `internal_people` lets the participants of a meeting of an
`internal` area (their names, never an address) reach a paired phone, which may then tick them present (unset: only
those of a `public` area), `lang` (`en` or `de`) is the language of the mails. A value that is not one of these stops
the start, said plainly.

**Meetings through the hub.** The engine's meetings are routes of the hub (a session needed; a paired phone gets
`meetings` and `meeting` cut by the class of the area, writes lines, photos and voice notes into the minutes and ticks
participants where they are released, see `docs/SECURITY.md`):

- `GET /api/tasks/meetings?since=&until=&area=&status=&task=&limit=&offset=`: the meetings whose days touch the window
  (days `YYYY-MM-DD`; without them the engine's default, 30 days back and 90 ahead), one page of at most 100.
- `GET /api/tasks/meeting?id=<area>/<slug>`: one meeting with its body, agenda, participants, documents and follow-ups.
- `GET /api/tasks/meeting/ics?id=<area>/<slug>`: the meeting as an iCalendar file to save (`<slug>.ics`, one event; a
  download, nothing is sent). Its `UID` is `<vault folder>:<id>` and stays the same; its `SEQUENCE` grows by one with
  each change of time, place or status since the last export (kept in `ics-sequence.json` in the settings folder), so
  a calendar takes the new file as the new version of the same event. Times are in UTC, from `tz` or this PC's zone; an
  all-day meeting is a day's event. What it holds follows the class of the area: a private or unclassified area gives
  none (`403 not_released`); an `internal` one title, time, place and service, its address to join only with
  `internal_links`; a `public` one also the address and the participants with an e-mail (the one with the role
  *Organisator* as organizer, *optional* as an optional one).
- `GET /api/tasks/meeting/thumb?id=<area>/<slug>`: the preview of a meeting for calendar and timeline: its `cover`
  (or `image`, the old name) made at most 96 px on its longer edge as PNG, else the picture of a board
  (`assets/boards/`), else a board's drawing as it is (SVG). Only a file below the meeting's own folder is read; the
  small pictures are kept in `cache/thumbs/` of the settings folder, never in the vault. `404 no_image`: none.
- `GET /api/tasks/meeting/transcript?id=<area>/<slug>`: the transcript of a meeting's call as text, for the tab
  Result: the file its `transcript` names, only directly below `assets/transcripts/` of the meeting's own folder and
  only one of text (`.vtt`, `.srt`, `.txt`, `.md`, at most 4 MiB), as `text/plain; charset=utf-8`. The page shows its
  lines with their times and can take them into the summary (`## Zusammenfassung`). `404 no_transcript`: none, a link,
  or a `.docx`.
- `POST /api/tasks/meeting_parse` with `{ "text": "<one line>" }`: the quick capture. The engine reads the line
  (`24.11. 9:30 90m Workshop @Raum_3.14 https://meet.google.com/abc #lib.nvim/alpha !-15m`) into a proposal of a
  meeting (`tasks.meetingparse`: title, fields, the service of the address, the words it could not read); nothing is
  written. One line of at most 1000 bytes without control characters, in the body so it is in no log of an address.
- `POST /api/tasks/board` with `{ "id", "name", "if_match"?, "ink", "svg" }`: a whiteboard of the page's drawing surface
  saved into `assets/boards/` of a meeting, task, plan or project (`<name>.ink.json` and `<name>.svg`, the engine's
  `board_save`). A board that is there is replaced only on the version read (`if_match`, the `etag` of its last save);
  otherwise the answer is `conflict` with a free name (`<name>-2`). The strokes are read back with
  `GET /api/tasks/asset?file=assets/boards/<name>.ink.json`. Not for a paired phone. The page opens a board again from
  where it was made: a line of the minutes of a meeting, the detail of a task in its folder form and the links and
  attachments of a plan or project each have ✎ beside every `<name>.ink.json` the engine lists among their files
  (`assets` of the task document, capability `task_assets`, and of the plan or project entry); a preview alone offers
  nothing to draw on.

Meetings are made and changed through `ops` (`meeting_new`, `meeting_set`, `meeting_close`, `meeting_capture`,
`meeting_attend`, `meeting_followups`). The page opens the address to join of a meeting only when it is `https://`
(`ui/src/lib/meetingLink.ts`), in a new tab of the system's browser (`rel="noopener noreferrer"`), which hands Teams or
Zoom on; other schemes (`msteams:`, `zoommtg:`) are shown, never opened.

**Calendar entries through the hub.** A calendar entry records what was or is (work on a case, a break, an absence);
it is not an appointment (that is a meeting). The engine keeps one file per day, `<area>/TIME/<YYYY-MM-DD>.md`
(capabilities `time_entries` and `time_ops`). `GET /api/tasks/time_entries?since=&until=&area=&type=&tag=&source=` answers
the entries of a window of at most 400 days with the engine's sums per day and type; they are written through `ops`
(`time_add`, `time_set`, `time_remove`, each with the engine's inverse for Undo, and `time_import`, which takes a
`time-blocks/1` document of another program by key: a dry run is the preview, a second import changes nothing, an entry
changed by hand stays). In Worktime one line makes an entry too (capability `time_log_entry`, operation `time_log`):
*10:30 Case XY #sap-1*, or a text with *From* and *To* beside it. While you type, the engine says what the line does (the
time on the quarter hour, the entry that ends there); only what it said is written. A hand-made entry has priority over imported ones: the engine
counts each minute of a type once and says per entry how much of it counts (`counted`, `covered`). In the hour grid of the calendar and of Worktime a
covered imported entry is hatched and names what lies over it (*covered by 09:00–12:00 Review: counts no minute*), a
partly covered one says how much of it counts, in its block too (`1:00/1:30`: what counts and the whole); the sums are the engine's. The hub holds the answers of a window for the state of the vault and counts every change of a
day file its watcher sees (those of private study time in `<area>/STUDY/` too): a day file written or removed outside the hub (Neovim, the CLI, a sync) is read again at the
next question. A window that holds today is held for the minute only: an **open entry** (`- 09:00- work: Title`, an engine with
the capability `time_open_entries`) counts up to now, and the calendar and Worktime read such figures again every minute
(not while the tab is hidden; once when it is shown again).
A vault can have **types and categories of its own**: the engine reads them from `time-types.json` in the root of the
vault (`tasks time types`, `tasks time type add`, or `:Tasks time types` in Neovim, or the options, *Time types* below). An entry of such a type has the name and the mark of the definition and the colour place (1 to 12) of its
category, a neutral colour without one; two categories can share a colour, so the legend and the tip always name the
type. A hidden type is not offered any more, but stays named where an entry of it is on view. An entry of a type the file
does not have (any more) stays too, in the neutral colour with its word (*Unknown: club*). A file the engine cannot read
leaves the built-in types; the calendar and Worktime say so, and name what of the file is left out (capability
`time_type_list`, `GET /api/tasks/time_type_list`). A change of the file outside the hub shows without a reload.
**Time types** (menu Options, the legend of the calendar and of Worktime, and the notice about a faulty file; capability
`time_types_edit`) lists every type under its category with colour, mark and effect. A built-in one can only be hidden
and shown; a type or category of the vault is made, changed and removed there. Before a change is saved the engine is
asked what it does: when entries count otherwise afterwards, the tab names how many and of which days, past months
too, and writes only after *Change it all the same*; it asks again when the number is another one by then. One that is
used is not removed but can be hidden. *Undo* takes a change back. When the file changed meanwhile nothing is
overwritten, and what was entered stays. A file with a fault is shown with the reason and offers no change.
*End open* in the form of an entry leaves its end out (the field says *open*; a second press gives it an end again),
and a new entry of work time for today starts with it (*New entry*, or a click in the hour grid at a time gone by; a
range that is dragged, a later time and another day have an end),
*Work from now* in Worktime writes one, and *End now* closes it at the minute of the click. In the hour grid an open
entry is one line at its beginning, on the right of the column, dashed and in a colour of its own; the line says how long
it runs. A drag or Shift with the arrows moves its beginning and leaves it open; its length has no edge to pull and no
key: its end is set by *End now* or in its form. *Beginning open* (capability `time_open_start`) is the other side: only
the end is known (`- -10:00 work: Title`), the entry is one such line that ends at its end, a drag moves that end, and it
counts no minute until its form gives it a beginning. With an engine without that capability *End open* is the beginning and one step of the grid,
a plain range, said under the field. *Start now*, *End now* and *End open* are always in the form of a timed entry: each
sets only the time of its field (the day stays), and a span that is none says so like a typed one. *End now* in the bar
of Worktime is always there too: it ends the running entry (an open one first), and while nothing runs it sets the end
of the entry of today begun last. A note of an entry is read as Markdown in its form, and *Edit note* makes it the field,
which grows with its text. A relative link in it counts from the folder of the day file (`<area>/TIME/`): a task, a
meeting or a contact opens over the form, a report, a learning path, a plan or a project in its view (the form asks first
when it holds something not saved), an `https://` address in a new tab; any other target stays text. An entry with a note
carries the mark ≡ in the calendar and in Worktime. The calendar shows them as the layer **Time** (a switch and a type filter under *Show* in the side bar, both
remembered per vault; *Options* › *Appearance* takes the layer out of the calendar altogether): in the week
and the day a lane at the left of each column beside the meetings (in the plan of Worktime the whole column; away and breaks dashed), the day-long ones in the bar
above, the sums under the name of the day; in the month a chip of a day-long entry and the work of the day. *New entry*
opens the form of an entry, *Gaps of the day* (in the day) lists the stretches between the entries that none covers, each
with a field that makes an entry of it (the engine finds the gaps, over every type whatever the filter shows; capability
`time_gaps`, without it there is no such button), *Import entries ...* the import of a file (casedesk writes one with
`:Cases worklog blocks`). Not for a phone. In the page opened from disk, casedesk-web (its view of the work time)
hands the entries in directly: the page asks with the entries and the dry run, and writes after a yes (`docs/SECURITY.md`,
requests of another page); the area, `Zeit` for casedesk, has to exist as a folder of the vault. The other way round,
when such a page is open and answers the calendar's question, the bar of the layer offers *Fetch calendar entries ...
(casedesk)*: a day, its week or a span of up to 62 days, summed up or exact, time away, breaks and notes only when ticked;
the other page asks there first, and the entries are written after *Import* to the dry run.

**Files of an entry.** With an engine that keeps them (`time_assets`), the form of a saved entry lists its files (add, paste,
drop, *Remove*). The name of a picture opens it larger, that of a video or a sound plays it; another file (a PDF, a
transcript) is its name only, as with a task. The web variant lists the names and opens none.

**Project and case on an entry.** With an engine that keeps them, the form of a calendar entry offers two more fields. *Project*
(capability `time_projects`) is a free token (letters, digits, `.`, `_`, `-`, up to 60) the engine checks against no list; the
projects of the day's entries are offered as suggestions, and a new one is typed, a bad one says so and holds the save. *Case* and
*Flow* (capability `time_cases`) mark a support entry: a SAP or a Customer Support case, worked as a handover or Follow the Sun (the
flow shows only once a case is chosen, and goes when the case is cleared). The figures of Worktime then add, beside the hours per
tag, **hours per project** and **hours per case** over the window shown.

**Private study time in the calendar.** With an engine that keeps it (capability `time_study`, one file per day in
`<area>/STUDY/`) the calendar has a second layer, **Study time**: off until you switch it on or enter some, and remembered
per vault. Its entries stand beside meetings, work time and other calendars in a colour of their own with the mark `ST`
(German `LZ`), and their hours are named apart, in the week and the day after the sums and in the month on a line of
their own: they never count as work time. *Further training (with study time)* in the type filter shows `training`,
`online_training` and the study time together. The form of an entry chooses the calendar, work time or study time (a
change moves the entry), and with the capability `time_path` the learning path the time was spent on and, if wanted, a
point of it that has a key; the view *Learning time* adds both up per path. It works the same in the page opened from disk.
The hub reads it with `GET /api/tasks/time_entries?...&calendar=study`; without `calendar` the answer is the work time.

**Contacts through the hub.** A contact is a person of a third party, one file in `<area>/CONTACTS/` (capabilities `contacts`
and `contact` of the engine). `GET /api/tasks/contacts?area=&limit=&offset=` lists them by name (one page of at most 100; the
page reads them all, up to 1000), `GET /api/tasks/contact?id=<area>/<slug>` reads one with its text and its notes; they are
written through `ops` (`contact_new`, `contact_set`, `contact_delete`, each with the engine's inverse for Undo). A session is
needed. `GET /api/tasks/contacts_export?format=vcf|csv&area=&tag=&org=&version=3|4&delimiter=comma|semicolon|tab&bom=1&raw=1`
answers the contacts as one vCard or CSV text to save (capability `contacts_export`), and the operation `contacts_import`
of `ops` makes contacts of the text of a picked file (capability `contacts_import`; a dry run is the preview, a duplicate is
reported and never overwritten, no inverse). Neither is for a phone. A paired phone gets them cut (decided 2026-11-24, `device_cut::contacts`, `device_cut::contact`): only the
contacts of `public` and `internal` areas (a private or unclassified area is not there, fail closed), and the mail
addresses, numbers, text and notes only of a `public` area or of an internal one with the setting `meetings.internal_people`
(the same as the people of a meeting); otherwise the name, organisation, role and tags. A phone makes (`contact_new`, at
`create`) and changes (`contact_set`, at `change`) a contact only there and only with the fields of its form; it never
deletes one (`contact_delete` is for the PC). The engine names no mail address and no phone number in any message; the page does not either: a
status says "saved" and offers Undo, the label of a link names the person, and what a refused change shows next to the
contact (the conflict center) is the data the person typed.

**Learning paths through the hub.** The engine's learning paths (`<area>/ROADMAP/paths/<slug>.md`) are routes of
the hub (a session needed; a paired phone gets them cut, see above), asked fresh each time (the state the hub holds answers by is
over the tasks, not the paths):

- `GET /api/tasks/paths?area=&include_done=1`: the open learning paths with their progress (learned, seen, dropped,
  open), no tree; with `include_done=1` (an engine with `requires`) the finished ones too.
- `GET /api/tasks/path?id=<area>/<slug>`: one path with its body and its tree as a flat list in document order.
- `GET /api/tasks/paths?levels=1`: the same with every level of each path (an engine with `paths_levels`).
- The reads of the tab **Lernpläne** over all paths, each needing the engine's capability of the same name:
  `GET /api/tasks/learn_next?area=&path=&machine=&n=` (what to learn next in every running path),
  `GET /api/tasks/learn_notes?q=&kind=note|link|image&area=&path=&include_done=1&limit=` (the notes, links and images of
  the points, the engine searches), `GET /api/tasks/learn_evidence?competence=&area=&path=&include_done=1` (the
  evidence), `GET /api/tasks/learn_questions?area=&path=&all=1` (the questions of the self checks one by one, those due
  today or every one), `GET /api/tasks/learn_history?since=&until=&step=day|week|month&area=&path=` (the series of the learning
  figures) and `GET /api/tasks/competences?area=` (the fields of knowledge and their scale).

A point is ticked, marked seen, dropped or blocked with `node_set`, made a task of its own with `promote` and taken
back with `unpromote` (through `ops`).

The area **Learning** of the rail (there only when the engine has the learning paths) holds the views of the learning
plans as tabs (Overview, Next learning step, Learning paths, Competence map, Knowledge, Badges; the catalogue, the
statistics and the learning time behind *More views*); a view the engine cannot serve, or one not built yet, is left out
rather than greyed, and a link to one not built yet shows the overview with a word that says so. The palette (Ctrl+K) has "Go to ..." for each of them ("Go to Overview of the learning plans").

The area **Documents** of the rail holds the page *Look up* and, when the engine serves `reports` and `report`, two
views: **Reports** (`#view=reports`: the files below `ROADMAP/reports/` of each area, written once for an
occasion) and **Reference works** (`#view=references`: those below `ROADMAP/nachschlagewerke/`, kept current, with the
day of their `Stand` line). Each lists its documents by area, newest first, with a filter by words, tag (`tags:` of the
frontmatter), area and month; the words are looked for in title, id and tags at once and, a moment later, in the text too
(by the engine, capability `reports_filter`; not for a phone). The reports start with the current month (one without a
document: with the newest that has one); *Show all months* takes the rest, which is there already, and a search looks
through all of them unless you chose a month. The list does not wait behind the other questions of the page, and it is
shown at once when the tab is opened again. A
click reads one beside the list (`&report=<id>` in the link, so a document can be bookmarked and opened in a new tab).
The engine says which references of the text lead somewhere: a task (`lib.nvim/alpha`), another report or reference work,
a file in a folder beside the report, a rule of the rules-vault (`ABC-12`, when the engine finds it there once) and a
commit `repo@sha` of a repository the vault names in `commit-links.json` (`{ "version": 1, "github": { "<owner>":
["<repo>", ...] } }`, see the README of tasks.nvim) are links, everything else (a typo, a commit of another repository)
stays text. A commit opens its page on GitHub in a new tab, in the web variant as well. A click opens an open task beside the document or in its float, a finished one read only,
another document in the reader (with **Back** to the one before), a rule in a float with its title, ruleset, severity
and text (`&rule=<ID>` in the link; Escape or Back closes it) and a file in the file view in place of the text
(`&file=<path>` in the link; *Back to the text* or Back closes it); a middle click or Ctrl+click opens the link in a new
tab. A bar stays above the text while it scrolls: **Contents** lists the headings, each a jump, and *Find in the text*
marks the hits in the open document with their number (Enter goes to the next one, Shift+Enter to the one before, Escape
clears the field). The files of the folders beside a report are listed below it and open the same way. Under them, **Named by** lists the
other documents and the open tasks whose text names this one (there only when the engine serves `report_named_by`).
The finished tasks are searched only on **Also show finished tasks** (an engine with `report_named_by_finished`): the
first read takes a few seconds, runs beside the other questions of the page and is given up when another document is
opened. The file view shows a file by
its kind (the module of appkit-ui): a CSV or TSV as a table with a switch to its raw text, JSON, YAML, TOML, INI, Lua
and log lines coloured, other text plain with line numbers (only the first 512 kB, with a note), markdown in the reader,
a picture. A PDF or an HTML file is only a link into a new tab: the PDF as it is, the HTML behind a first line of its
own, a CSP that lets it run no script and fetch nothing. Office files and archives show their name and, in the page of
the hub, *Show in folder*. A code block of a report or of a task's text (` ```json `, ` ```lua `, ...) is coloured the
same way. The engine finds the rules-vault by its setting `reports.rules_vault` or by
`RULES_VAULT`, which the hub passes on (Options > *Engine variables ...*). Both views are in the web variant too; there
a rule id stays text (the browser has no rules-vault). The page reads them through these routes (a session needed; a
paired phone gets the first two, cut to the released areas and without files, rules and commits, for its own reader, and
not the rest):

- `GET /api/tasks/reports?area=&kind=report|reference`: the documents of the vault or of an area.
- `GET /api/tasks/report?id=<area>/<name>` (a reference work: `<area>/ref/<name>`): one document with its text, its
  files and its references (`raw`, `kind`, `target`, a rule with its `ruleset`), as the engine reads them.
- `GET /api/tasks/rule?id=<ID>`: one rule (`ABC-12`) with its title, ruleset, severity and text.
- `GET /api/tasks/report_file?id=<report>&file=<path>`: a file the report names (one beside it, or one its links lead
  to; the path relative to the vault), sealed; a text only its first 512 kB (`X-Truncated: 1`), an HTML file as plain
  text. `POST /api/tasks/report_file_reveal` `{ "id", "file" }` shows its folder in the file manager (not in the web
  variant). See `docs/SECURITY.md`.

**Engine variables** (Options > *Engine variables ...*, only in the page of the hub: the web variant has no
process environment, and a phone does not change the settings of the PC). The engine runs with a short list of variables
of the machine (`PATH`, `TEMP`, `HOME`, `REPOS_DIR` and the vault). This list names more that the hub passes on, with the
value the machine has; a name that is not set there is not passed, and the page shows only whether each one is set,
never its value. By default it is `RULES_VAULT` (the rules a report names). Saving checks the names (letters, digits and
`_`, at most 32 names), writes `engine_vars` to `config.json` and starts the engine anew, the way choosing a vault does;
a list the engine does not start with is refused and nothing changes. The routes, the page of the PC only:
`GET /api/tasks/engine_vars` (`{ vars: [{ name, set }], defaults, max }`) and `POST /api/tasks/engine_vars`
`{ "vars": ["NAME", ...] }`.

**Reading places** (Options > *Reading places ...*, only in the page of the hub). A link of a learning point
to a PDF beside the vault (`[3.1 Processes](../../../../Books/os.pdf#page=132)`) opens with a click in the viewer of this
machine, but only when the PDF lies below one of the folders entered here; by default there is none, and nothing opens.
The *standard viewer* is the program the system opens a PDF with: it opens the file at its beginning, and the page says
which page to turn to. *SumatraPDF* opens it at the page; it is offered when it is installed, and nothing installs it. When
it is gone later, the standard viewer opens the file and the page says so. Only PDFs open. The settings are `reading` of
`config.json` (`{ "folders": [...], "viewer": "system" | "sumatra" }`). The routes, the page of the PC only:
`GET` and `POST /api/tasks/reading`, and `POST /api/tasks/open_link` `{ "kind": "path" | "task", "id", "point", "link",
"etag" }`: the page names the point and the number of the link, never a file. See `docs/SECURITY.md`.

**Cloud folders** (*Cloud folder* beside *Attach file* in the detail of a task, only in the page of the hub). OneDrive,
Dropbox, Google Drive, Nextcloud and iCloud keep a folder on this PC; the hub finds it in its usual place, and *Folders of
this PC* in the dialog takes another one, or that of SharePoint, through the folder dialog of the system. Nothing is asked
of a service and nothing is uploaded there. A file or a folder is attached *as a reference* (`cloud_refs:
[dropbox:Plans/a.pdf]` in the task; the file stays where it is), a file up to 5 MB also as a *copy* in the vault (the limit
can be changed there). The detail lists the references with what each is on this device: on another PC it is looked for in
the folder of the same service there, and without the service it says *not reachable*. A file whose content is only online is
marked and never downloaded: it can be a reference, not a copy. *Show in its folder* opens the file manager. The web
variant shows the names only, a paired phone gets none of it. The settings are `cloud` of `config.json` (`{ "roots": {
"dropbox": "D:/Dropbox" }, "copy_max_mb": 5 }`). The routes, the page of the PC only: `GET` and `POST /api/tasks/cloud`
(`{ "pick": service }`, `{ "remove": service }` or `{ "copy_max_mb" }`), `GET /api/tasks/cloud_refs?id=`, `POST
/api/tasks/cloud_list` `{ "service", "path" }`, `POST /api/tasks/cloud_open` `{ "id", "ref" }` and `POST
/api/tasks/cloud_copy` `{ "ref" }`. See `docs/SECURITY.md`.

**Hub** (Options > *Hub ...*, only in the page of the hub). Shows that the hub runs (with its version), whether its
engine is ready or the code of its problem (`nvim_not_found`, ...), and whether the hub starts at login. **Restart
engine** starts the engine of the vault that is read anew without choosing another vault, for example after Neovim or
the engine was updated; nothing is written. The engine before answers until the new one is there, and stays when the
new one does not start (the message says why). The web variant shows no state here: its engine runs in the page. The
routes, the page of the PC only: `GET /api/tasks/control` (`{ engine: { ready, problem }, actions }`) and
`POST /api/tasks/control` `{ "action": "restart_engine" }` (the one action; anything else is refused).

The view **Learning plans › Overview** (`#view=learn`, the first of the tab) is the glance: the tile **My learning** with
a period (**Today | Week | Month | Quarter | Year**, as the calendar has them, kept on this device) and, from the series
of the learning figures (an engine with `learn_history`), the points learned, the XP (gamification on), the learning
time, the learning days and the streak, each against as many days of the period before in words with ▲/▼ ("+5 vs
last week to Wednesday": Monday to Wednesday against Monday to Wednesday), and the bars of the period (**As table**
shows the same figures as a table). Before the series begins it says from when; without it the tile shows today's state (learned of all points) and why. Beside it the first three next learning
steps (each opens its point in the path), the running paths (the last active first, with progress and level), the next
level of each path within reach (badge, what is missing, its reward) and the number of open rewards. A narrow window
draws the tiles one below the other.

The view **Learning plans › Learning statistics** (`#view=learnstats`) is the history: a period (**Week | Month |
Quarter | Year** as the calendar has them, or **Free …** with two days; kept on this device), **Project** and **Path**
(one path is asked of the engine, its streak is its own). It draws the XP (the points without gamification) per day,
week or month, learned and seen, with their running sum as a dashed line; the learning time per week stacked by path
(the five with the most hours, the rest as "Others", each in its colour and every other one striped, named in the
legend); the learning days as a calendar (weeks by weekdays, five stages, the number in the tooltip) with the current
and the longest streak; the pointer over the bars of the XP and of the learning time, or the arrow keys on them, names the figures of the
nearest bar at once, as the history of the statistics does; and a row per path with what it learned, its XP, hours and the level it reached (and when).
Every chart has **As table**; the menu Project saves, copies, prints or pictures the tables (a path of a private area is
not named in them). Before the series begins the bars count only the finished tasks promoted from a point, marked
"incomplete"; without the series (an engine without `learn_history`) the view shows today's state per path.

Four views of the tab gather what all learning paths hold (each only with the engine's capability, the first two only
with gamification on):

- **Badges** (`#view=badges`, capability `paths_levels`): the badge of every level of every path, earned ones in colour,
  open ones grey with a lock and a ring of the way to go; filter (all, earned, open) and grouping (by path, by date).
  The arrow keys move between the tiles, Enter opens the detail below the group (level, date, what is missing), Escape
  closes it.
- **Rewards** (below the badges; `#view=rewards` leads there, `path_reward`): the rewards of the levels reached and not granted yet, each with
  **Granted** (writes `[x]` into the path, with Undo in the word that follows), the granted ones with their date (and
  **Not granted after all**), and the coming ones with the way to go.
- **Competence catalogue** (`#view=competences`, `competences`): the fields of knowledge of the vault's `competences`
  files, grouped, each with its stage in theory and practice on a ladder of eight rungs, the targets in 12 and 24 months,
  the evidence and the paths that teach it (a click opens the path); filter and sort, the file's text below a row.
- **Evidence** (`#view=evidence`, `learn_evidence`): the evidence points of all paths, given and open, grouped by field
  of knowledge (or by path), with what each proves, a link to the proof and **In the path**, which opens the path on
  that point.
- **The task of a point.** A click on a learning point that carries an exercise (*Task*, *Done when*, *Proof* in its note) opens it in a float with a field *Result*. *Save result* writes it into the note of the point, *Save and mark as learned* also ticks the point off (`Ctrl`+`Enter`); a point that asks for a proof is not learned without a result. A place of a recording in these texts plays in the float (a path in its folder form). A point without a task text says so and is ticked in the list as before.

The view **Learning plans › Learning paths** (also in the web variant, `#view=paths`) shows them: the paths with their progress
on the left, the chosen one as a tree on the right, with a bar counted apart (learned, seen, not applicable, open).
A learning path may be part of a plan (`plan:` and `phase:` of the path, an engine with `path_plan`), also beside its
learning project: *Edit title, status, project and more …* sets both. The stages offered are those of the plan (without a plan, of the project), and
the line under the title leads to the plan. The plan view shows the learning paths of the chosen plan on a line of their
own, apart from its tasks: how many are finished, their mean progress, a button per open path, and as a hint the ones of
an earlier stage that are still open. Nothing waits for them, and they do not keep the plan open: finishing it names the
paths that stay open, before and after.

A learning project (`project_kind: learning` in the project file, an engine with `project_kind`) stands above its paths:
its name opens and closes them, beside it how many are finished and the mean progress, below them the way to its page.
Paths of no learning project follow under a head of their own; without a learning project the list is plain. The project
tree of the tab *Plan* leaves learning projects out.
A click (or a tap) on the mark of a point ticks it as learned or sets it open again; its menu **More** sets it seen,
not applicable or blocked, each with a reason it asks for first (the key it waits for, for blocked), writes its note
(an engine with `node_note`) and promotes it: the task is made and opened. A parent has no mark of its own, and a
promoted point shows its task with the task's status, or how it ended once it is finished. A link of a point opens in
a new tab without a referrer. The view only shows what the engine counted and sends what was chosen, on the version
it read; when the file changed meanwhile it says so and reads the path again.

With an engine that counts hours (capability `path_hours`) a point shows its own (`4–6 h planned · 2 h done`), and a path
with a schedule has **Sessions** above its tree, folded: a table of the sessions with planned and done hours, state and
result, the same as under *Learning time*.

With the capability `path_from_draft` the head of the view has **From a draft**: paste the text of a draft (or pick a `.md`
file) and the area. The engine judges it as `check` judges a path (`path_from_draft`, first as a dry run while you
type); its findings are listed as plain text with line and code, a click selects the line in the field, and **Create the
path** is offered only for exactly the text the engine passed. A draft above 100000 bytes is never sent. The same in the
web variant (its engine is the same Lua); a paired phone is never offered it and the hub refuses the operation for it.

With an engine that counts XP (capability `xp`) the view also shows the XP of each point (`25 XP`; a promoted point
the `xp:` of its task), the path's XP as a second bar (`120 / 300 XP`), the level reached with what is missing to the
next (`Level 2 (Profi) · 30 XP to level 3`) and the open rewards of `## Level`, each with **Granted** (`path_reward`:
`[x]` in its line). **XP …** in a point's menu sets its XP (`{xp=N}`), filled in with its own or the engine's
suggestion; empty removes them. A level reached since the path was looked at last is said once, in one line, with its
reward; the first look at a path only notes its level. Everything here is optional and quiet: **Options › Appearance ›
XP, levels and rewards in learning paths** turns it off (kept per browser), the progress stays. The badge of the level
reached stands beside it, and the badges of all levels below the bar (the ones not reached yet grey).
**Set levels and rewards …** (with an engine that writes them, capability `path_levels`) opens a form below the bar:
per level a threshold in XP or percent, a name, a badge (a picture of the path's `assets/badges/`) and a reward, and a
reward for the whole path. The engine writes them into `## Level` as one change (`path_levels`, undone in the toast) and
judges them; a refusal (thresholds that fall, a name too long) is said and the form stays open. With ai-desktop found, its
functions shown and an engine that stores a badge (capability `attach_badge`), **Have it drawn …** beside the badge of a
level lets ai-desktop draw one from a few words: only those words and the title of the path go out, the proposal is
shown as a picture, and **Accept**, **Reject** or **Again** decide. An accepted picture stands in the row and is stored
below `assets/badges/` of the path only when the levels are saved; rejected, or in a form closed without saving, it
leaves nothing. **XP of the task …** in
the menu of a promoted point sets the `xp:` of its task (`set`), which the point counts.
**Edit title, status, project and more …** (capability `path_set`) opens the head of the path as a form: title, status (planning,
doing, parked), project (the open projects), areas, tags (an engine with `path_tags`), links, icon and cover (a picture of the path's `assets/`). Only what
changed is sent, as one `path_set` on the version read (a path changed meanwhile is a conflict, never overwritten); an
emptied field removes its key, and the toast undoes it. The engine judges every rule (an unknown project, an icon that is
none) and its reason is shown. Without `path_tags` the tags field is not offered: a field that cannot show what is there would
overwrite it blind.

The view **Learning plans › Competence map** (`#view=pathmap`, an engine with learning paths) draws the paths as a map: each
path a box with its stage by colour, symbol and word (finished, in progress, waits for …, not started, paused), its
progress and, with XP on, its level; each project a frame around its paths; each `requires` an arrow from the
requirement to what builds on it, hard ones solid with a filled head, soft ones dashed with an open one, open ones in
the warning colour. A path stands one stage to the right of the longest chain before it (a project's requirement
counts for all its paths); a circle of requirements stands last in a red area of its own, a requirement that names
nothing as a red ghost box. A soft requirement not met only puts a "!" on the box; a hard one makes the path wait.
What is met, what waits and the circles are the engine's (capability `requires`; without it the boxes stand without
arrows and a note says why). A click (or Enter) opens the path, a middle click or Ctrl in a new tab, the title of a
frame opens its project. Pointing at a box (or the focus on it) brings its chain forward; Space holds it, `f` shows
only that chain, Esc lets go. The arrow keys walk the chain (Alt: the next one of several), up and down the stage,
`/` finds a path, `+`, `-` and `0` zoom (also Ctrl with the wheel, 50 to 150 %, **Fit** fits the width). **Hide
finished** and **Map | List** are kept per browser; the list says the same as a table per project (stage, progress,
what a path needs and what it is a requirement for) and is the start in a window narrower than about 600 px.

With the right to change paths (`path_set`) the map also sets and removes requirements; without it nothing of this is
offered. Drag a box onto the path that is to build on it (on a touch screen take the box by its grip; hold Alt while
dropping for a soft requirement), or press `l` on the requirement, walk with the arrow keys to the path that is to
build on it and press Enter (hard) or Alt+Enter (soft); Esc stops. An arrow is a button: Enter opens its menu (make
soft or hard, remove) and Delete removes it. The engine writes the file and refuses a circle with its reason; the map itself
refuses a path that is finished, the same path, or one that names it already. Hard or soft is one gate per file: turning one arrow soft turns all requirements of that
path soft, and the status line says so before it happens.

The view **Learning plans › Next learning step** (`#view=learnnext`, an engine with `learn_next`) shows a card for every
running learning path with the next point to learn now and, folded below, the two after it; the engine chooses them
(open, not blocked, not optional, in the order of the file; the paths active last first). A card names the stage, the
source of the point, its planned hours and XP; **Learned** marks it, **Seen…** and **Does not apply…** ask for a reason
first, **Open in the path** shows the point in the view of the paths. On a focused card `l`, `s` and `n` do the same and
Enter opens it. A point under `{safety}` says so and asks before it is closed (in the view of the paths too); only a
yes sends it. **Project** and **Machine** narrow the list (the engine leaves out what the machine does not take).

The view **Learning plans › Question cards** (`#view=learncards`, an engine with `learn_questions`) asks the questions
under `## Selbstcheck` of the learning paths, finished ones too, one card each. A card shows the question alone; answer it
in your head or in the field (nothing of it is saved), then **Compare** (`Ctrl`+`Enter` in the field) shows what the author
wrote below the question, or leads to the path when nothing is written there. Such an answer is indented and stands after
a blank line: a line right below the question still belongs to the question and is shown with it. **Knew it** or
**Did not know it** is written down, and the card says on which day the question comes again: a missed one the next day, a known one after a
week, then four, then twelve. The choice can be changed on the same day, on the card (**Previous**) or later under
**Answered today**. The questions due today come one after the other; the ones never answered are not due and are begun
per path. A run left for the path goes on where it was. The engine decides what is due.

The view **Learning plans › Learning time** (`#view=learntime`, an engine with `path_hours`) lists the paths that plan
hours (`{h=N}`, `{h=N-M}`) or record them (`{done_h=N}`): planned, done, left, a bar of done against planned (more than
planned in the warning colour and as "+3 h") and, once the series of the learning figures reaches four weeks back, the
weeks until done at that pace. With an engine that counts it (`time_by_path`), three columns show the time recorded in
the calendars for the path over the last 365 days: work, private study and their sum (as `tasks time paths`), beside the
hours done, which are noted by hand, and never added to them; time recorded for a finished path or one that is gone is
named below the table. Private study never counts as work time. A row unfolds the sessions of its path (as `tasks path --schedule` lists them); a narrow
window draws each row as a card.

The tab **Learning plans › Knowledge › Notes & sources** (`#view=learnnotes`, an engine with `learn_notes`) finds the notes (the
`> ` lines below a point), links and images of the points of all paths; the engine searches the label, the note and the
link. `/` puts the focus into the search; **All | Notes | Links | Images**, a path, a competence, a state and
**Finished paths too** narrow it. A hit names path, stage and point, marks the text found, shows a note cut (whole on
**more**, through the Markdown reader), a link as domain and title and an image as a small preview (larger on a click).
Enter on a hit opens its point in the view of the paths.

**Images in the texts.** A Markdown image of a file below `assets/` of the item's own folder (`![Syntax](assets/images/
lua.svg)`; `png`, `jpg`, `jpeg`, `webp`, `gif`, `svg`) is drawn as a picture in the text of a task, in the decisions and
the result of a meeting and in a point of a learning path, at most 24rem high; a click shows it larger (Escape closes
it). A file that is not there is the line *Image missing: <description>*. An address of another host, `data:`, an
absolute path or `..` stays its description as text and is never fetched; a video stays a link. An SVG is drawn only as
a picture (`<img>`), never as markup of the page, so nothing in it runs. The editor of a task's text says when an image
has no description (what a screen reader says, and what shows when the file is missing). The item's `icon` (an emoji or
an image below `assets/`) stands before its title in the task rows and in the head of a task, a plan, a project, a
learning path and a meeting: its own, else the one of the learning path its point belongs to, else the one of its
category (as it comes: learning 📚, bug 🐞, security 🔒, performance ⚡, docs 📄, tests 🧪). *Options > Lists ...*
(*Icons of the categories*) switches this last step off or sets one character per category (an emoji, or empty for
none; a text that is not one character is said at the field and not taken; *Choose ...* beside a field opens a list of
emojis to search by name in English or German, and the one chosen is taken as if typed), kept in this browser and put back by *Reset
everything*. Its `cover` stands in its head. The page reads each image with the session through one route:

- `GET /api/tasks/asset?kind=task|plan|project|path|meeting|checklist|time&id=<area>/<slug>&file=assets/...`: an image of
  the item in its folder form. `kind=time` with `id=<area>/<date>` (or `<area>/STUDY/<date>`) and
  `file=assets/<aid>/<kind>/<name>`: an image attached to a calendar entry of that day, as the engine
  lists it. The folder is the engine's (the file of a task, a path, a meeting) or the layout's (a plan, a project), never the page's; the path is plain and below `assets/`, also after every link is followed; a picture is at
  most 20 MB, a drawing 2 MB (`413 too_large`). `404 no_asset`: none; not for a paired phone (`403 not_for_devices`).
  The web variant answers the same route by reading the file from the chosen folder (not `kind=time`).
- `GET /api/tasks/media?kind=&id=&file=assets/...`: a recording of such an item (`mp4`, `m4v`, `mov`, `webm`, `mkv`,
  `ogv`; `m4a`, `mp3`, `aac`, `ogg`, `oga`, `opus`, `wav`, `flac`, `weba`), found under the same rules. It is read in
  parts: `Range: bytes=<from>-` answers `206` with at most 4 MiB from there (`Content-Range` says which bytes and how
  many there are), so any place of a long video can be read without the rest. Without a range only a file of at most
  4 MiB is answered (`413 range_needed`); a range behind the end is `416 bad_range`. `ETag` is the version (size and
  time of change), `If-Range` and `If-None-Match` count. `404 no_media`: none. With `kind=report` (`id` as in
  `report`) it is a recording below the `assets/` beside a report that its text links to; that kind alone is there for a
  paired phone, of the reports of released areas (every other: `403 not_for_devices`). The web
  variant answers the other kinds the same route from the chosen folder, the whole file at once (`200`; the browser holds it there).
- `GET /api/tasks/linked_file?kind=task|path&id=<area>/<slug>&link=...`: a file the text of a task or a learning path links
  to (`link` as the text has it, without `#page=...`), in the same parts. `task` and `path` list them for a paired
  phone as `linked_files` (`link`, `size` when the file is here, `github` when its repo is there); which are handed on is in
  [SECURITY.md](docs/SECURITY.md). `404 no_file`: none of them. Not in the web variant.
- `GET /api/tasks/chapters?id=<area>/<slug>`: the recordings of an item with their chapters (`tasks.chapters`,
  capability `chapters`), as the engine reads them from `<name>.chapters.vtt` beside each recording. `400 bad_id`: the
  id is no `<area>/<slug>`; not for a paired phone. They are written by the operation `chapters_set` (the whole list of
  one recording, on the version read), in the web variant by the engine in the page.

**Making a meeting in the interface.** *New meeting ...* in the *Project* menu, *New meeting* in the command palette
(`Ctrl+K`, for the task that is selected) and the button *New meeting* in the section *Meetings* of a task's detail (the
task filled in) open one form: on the left title, area, date, all day, beginning, end or duration, the time zone
(folded away), place, the address to join (the service the engine names, *Open* only for `https://`, *Copy*) and the
tasks; on the right participants (a row each: name, e-mail, role), notifications (chips `-15m`, `-1h`, the day before at
18:00, the day itself at 08:00, or your own, at most five), icon, tags and *Attach once it is made* (the first image
becomes the cover when ticked). While you type, a dry run of `meeting_new` names the meeting or says why the engine
would refuse it; nothing is written before *Create*. A line typed into the palette is offered as *Meeting from the
line: ...*: the engine reads it (`meeting_parse`) and the form opens filled in, with the words it could not read named
above it. Under the time the form names the meetings the new one would share its time with (compared in this PC's
time, a meeting of another zone converted; a cancelled one and one marked *Overlapping is fine* are none). *Overlapping
is fine* writes `overlap: ok`: the meeting gets no conflict sign in the calendar and no `meeting-overlap` from the
check. *Make a preparation task* has the engine make a task "Vorbereitung: <title>" ("Prepare: " in English) with the
meeting, due the day before, which the meeting names among its tasks.

A meeting with `tz` is shown in this PC's time with its own time beside it: `14:00–15:00 (08:00 New York)`, in the
list, the section of a task, the meeting page, and in the calendar (the block stands at this PC's time; a drag writes
the time back in the meeting's zone). A time the clock skips at a change of summer time is read as the one after the
gap, a time it shows twice as the first one; a zone the browser does not know is named as written and not converted.

The section *Meetings* of a task lists its coming meetings (the next first) and the past ones (the last first), each
with its time, the service of its address and its status; a click opens the meeting's page. The page has three tabs,
*Preparation* (agenda to tick, and *Take from the tasks*: the engine's proposals from the open tasks of the meeting and
their open questions, each ticked until you untick it, added to `## Agenda` with one click; documents: a link or a path added as a line of `## Unterlagen`, the tasks, the
participants, the buttons to attach as a task has, *Use as cover* for each image of its folder), *In the meeting*
(*Join*, who is there to tick, the agenda) and *Result* (decisions, follow-ups, the result, the recording, *Mark as
done*). All of them can be reached at any time (arrow keys, `Home`, `End`); the clock picks the one the page opens on:
before the meeting *Preparation*, from 15 minutes before its beginning to its end *In the meeting*, after it or once it
is done or cancelled *Result*. Every change is one operation on the version read (`if_match`).

**The test sheets of a task, from the phone** (through this hub; the testing hub runs them). Once, on the PC:

```
testing-hub phone pair --tunnel             prints a one-time pairing link of the testing hub
tasks-hub testing link "<that link>"        pairs this hub with it, with two keys of its own
testing-hub phone level <id> trigger        lets it start runs there (the id `testing link` printed)
tasks-hub devices level <phone> trigger     lets that phone ask this hub for a run
```

This hub reads no secret of the testing hub: it pairs like a phone does and keeps its own keys
(`testing-link-keys.json`, secret, and `testing-link.json` in its settings folder; `tasks-hub testing unlink` forgets
them, then revoke it there too). A phone then sees which sheets name a task (`testing_sheets`, `read`), starts them
(`testing_start`, `trigger`, with the confirmation of that very request on the phone, which this hub checks before it
confirms the one request to the testing hub with its own key) and follows the run (`testing_run`, `read`: the state, the
verdict, whether the sheets were red and what came of the block in the task, `written` and one word such as `changed`
or `missing`, never a text or a path of the testing hub; a run that is not of a task the phone may see is told as
`other`). A task of an area that is not released is not there for it.
A phone paired before it had a confirmation key pairs again to start a run. A running hub takes a new pairing at the
next request; after `unlink`, restart it.

**A file instead of a connection** (the third way, read only). `tasks-hub phone export <file>` asks the engine
directly (no running hub needed) and writes what a paired phone would be given, cut the same way (`MOB-02`): the
snapshot and the proposals of `next`, of the areas of the class `public` or `internal` only, as one JSON document
(`"kind": "tasks.phone_export"`, `"classes_asked": true`, `exported_at` in UTC, and `areas` with the `data_class` of each, as `/api/tasks/areas` names it).
Copy it to the phone however you like (a synced folder, a cable, a cloned repository); the phone page opens it and shows
it with the time of the file. Creating or changing a task still needs the hub. With no area released at all, nothing is
written.

**A repository instead of a connection** (`tasks-hub phone mirror`). The same document goes into a repository of its own,
which a phone can fetch while this PC is off. Set it by hand in `config.json`, with an empty **private** repository that
holds nothing else:

```json
"mirror": { "dir": "D:/tasks-mirror", "remote": "https://github.com/<you>/tasks-mirror.git" }
```

`dir` is a folder of the hub's own (made when it is missing); `remote` is never given a login, git asks its credential
helper as for any push. Without `mirror` the command does nothing and says so. It writes `export/tasks.json` and
`mirror.json`, always without the private areas and those without a class, whatever a paired phone sees, and leaves
`inbox/` (the wishes of the phones) and `results/` as they are. A commit is made only when something changed, so
`exported_at` is the time of the last change. When an area is not released any more, the branch begins anew with one
commit, so the area is not in the history; the wishes are taken along, and the command says that the server may keep the old
commits for a while. A vault of the work gets no mirror. The hub does not run the command by itself, and the phone page
does not read the repository yet. See `docs/SECURITY.md`.

For Android there is also an app around the same page, **tasks mobile** (`mobile/`, built and signed by hand on a
private machine): [docs/MOBILE.md](docs/MOBILE.md).

## The rolling build (the newest `main`, one click)

After every green CI run on `main`, the workflow `rolling` builds the program of that commit for Windows, Linux and
macOS and puts it on the pre-release [`latest`](https://github.com/WKDSteve/tasks-desktop/releases/tag/latest) (public,
no login needed);
the files are replaced each time. It is not a release (see `release.yml` for that): not signed, not tried by hand.
GitHub sometimes has no Mac for a build; the build then goes up without the macOS file and its page says so, and a
later build brings the file back.

| File | Use |
| --- | --- |
| `tasks-hub-windows-x86_64.exe` | double click (SmartScreen warns about an unsigned program: "More info", "Run anyway") |
| `tasks-hub-x86_64-unknown-linux-gnu.tar.gz` | the program for Linux (x86-64) |
| `tasks-hub-aarch64-apple-darwin.tar.gz` | the program for macOS on Apple silicon |
| `tasks-app-windows-x86_64.exe` | the shell for Windows (the window and the tray, see "The window of its own"); not started by double click: download it into the folder of `tasks-hub-windows-x86_64.exe` and run that with `install`, which lays it beside the installed hub |
| `install.ps1`, `install.sh` | install exactly this build (see above; they install the hub program, the shell is the file beside it as above) |
| `uninstall.ps1`, `uninstall.sh` | remove it again |
| `SHA256SUMS` | the checksums of all of them |

Started **without an argument**, the program starts the hub in the background if it is not running and opens
the browser with a one-time pairing link (a second double click finds the running hub and opens a new link). The
program of a rolling build or a release is a window program: a double click, the link in the Start menu and the login
entry open no console window. If something is missing, the message says what, in a message box (a debug build is a
console program: its console waits for Enter before it closes). From a terminal the program writes its output there,
but the prompt comes back at once (the shell does not wait for a window program); a script that needs the output or
the exit code pipes it, `(& tasks-hub --version | Out-String).Trim()`.

The **first** double click opens the page as every other one, and the page sets the hub up: it asks for your vault
in the folder dialog of Windows (an existing one, or a new one made in the folder you choose, with its first area;
or *Open the example vault*: the small example tasks.nvim brings, `examples/vault`, is copied into an empty folder you
choose, and that copy is your vault to look around in; the page says what is copied before you click, nothing is
written before you chose the folder and nothing that is there is written over;
or *GitHub …*: search the repositories of your account or give an address, and the hub clones the one you take into a
folder you choose; a clone that is there already in `REPOS_DIR` is offered instead. It needs `git`, and for the list and for
private repositories the [GitHub CLI](https://cli.github.com) signed in once:
*Sign in to GitHub* in that window does it, or `gh auth login`. GitHub is asked only after that click. The dialog *Vaults* has the same button),
for Neovim in the file dialog when none is found (the hub runs `nvim.exe --version` before it keeps it), and offers
to install the program to your user folder (no administrator rights; with a link on the desktop and the start at
login if you want them), or to replace another installed version. The installation stops the hub, copies the
program, starts the hub again from the installed copy and opens the page anew. A no is noted in `setup.json` in the
settings folder, so it is not offered again. No console window opens for any of it.

In a terminal, `tasks-hub setup` asks the same questions there (where your vault is, whether to install; an empty
line skips the vault) and then starts the hub; a build of your own started from a terminal (a console program)
asks them on its first start too. Without a person at the console (a pipe, a script) nothing is asked;
`TASKS_DESKTOP_NO_SETUP=1` switches the questions off. The program of a rolling build or a release (Windows, Linux, macOS) carries its engine (Neovim 0.12, cut down, with tasks.nvim and lib.nvim, see `tools/nvim.lock`): what is set by hand goes first, then that, then what is found on the machine. A build of your own without `TASKS_HUB_ENGINE_BUNDLE` needs Neovim 0.12+ and checkouts of `tasks.nvim` and `lib.nvim` (the engine), found through
`TASKS_ENGINE_DIR` and `LIB_NVIM_DIR`, `REPOS_DIR` or the settings file; the vault is `TASKS_VAULT`.
`tasks-hub --version` names the commit of the build; `tasks-hub stop` ends the hub.

### A hub in the background ends itself

A hub that `start` or a double click put in the background has no window, so nobody would notice one that is
left over (an install that was cancelled, a browser that never opened, a tab closed days ago). It therefore ends
by itself **ten minutes after the last page was closed** and says so in `hub.log`; the next double click or
`start --open` starts it again. "A page" is a connection on which the hub accepted a session (the open tab on the
PC, the page on a paired phone); a program that only asks who runs on the port does not keep the hub alive.

It stays when you gave it an order to:

- it starts with your login (`tasks-hub autostart on`, the switch in Options > *Behaviour ...* or the one of its tile in
  hub-desktop), or hub-desktop started it with itself at the login,
- a phone is paired (`tasks-hub devices` lists them): the phone reaches the hub when no page is open on the PC,
- `config.json` says `"keep_running": true`: the switch "Keep the hub running in the background" in Options > *Behaviour ...*
  writes it (and takes it out again). The hub reads it when its ten minutes are over, so the switch acts without a
  restart.

A hub in a terminal (`tasks-hub serve`) is not affected: it runs until Ctrl-C. When a double click or
`start --open` started the hub and the page then cannot be opened, the hub is stopped again at once and the message
says so. `install --autostart` that fails in a later step takes its login entry back, and `uninstall` stops the
hub before it removes the entry and the links. `TASKS_DESKTOP_ALONE_SECS` (1 to 86400) sets another time than the
ten minutes.

**What an open page does then.** "A page" is a connection, not a tab: a browser that puts a background tab to sleep
(the memory saver of Chrome, sleeping tabs of Edge) closes it, so a hub can end while its tab is still there. The page
notices (its event stream broke and `hello` does not answer) and says so in a quiet line above the view (and the hub's field in the status bar turns red), with the way
to start the hub again and a button that copies the command (`tasks-desktop` in the Start menu, or `tasks-hub start --open`); a page in a browser cannot start a
program itself. The list, the open task and what you typed stay where they are, and what is not saved is named as not
saved. When a hub answers again:

- the same one (it was only out of reach): the page reads again and goes on by itself;
- a new one (started anew, so it knows nothing of the old session): the page says that it needs the new link and
  keeps everything on the screen meanwhile. Come back to the old tab once the start has opened its own page: the old
  tab takes that session over when it gets the focus. Or paste the link of `tasks-hub link` into the address bar of
  the old tab. Either way the page goes on where it stood, with what you typed.

A session that the hub of the page itself refuses (it was ended there) still empties the page and asks to pair.

### The status bar

The line at the bottom of the page holds the states that last, so that none of them pushes the view down: the vault, the
connection to the hub (or that the list comes from the cache, and how old it is) and, only while there is something to
say, that this browser cannot write, how far the vault is behind its server, the conflict copies of a sync service and
claims of other machines that are old. *In the background* names what the page is loading, saving or making right now
("loading reports") and goes when nothing is under way; what takes less than a moment is not shown. Last on the right, in every view, stands *Keys and help*: the keys of the view that
is open, the keys of every page and the documentation. A field that opens says the whole sentence and what to do. A banner over the view
is left for what needs you: the hub ended or was started anew, or folders of the vault could not be read.

### The vault follows its server

A vault that is a git repository with a remote `origin` gets the commits of other machines only when somebody pulls
them; until then every figure is old. The hub looks every three minutes (`git fetch` of the one branch) and, when the
server is ahead, moves the vault forward itself, and only when nothing can be lost. Without commits of this machine that
is `git merge --ff-only`. Commits made here that the server lacks are put upon its newest one, as a `git rebase` does
it (same author, date and message, signed when they were or when `commit.gpgsign` says so; the old ones stay in the
reflog); one that has landed already, apart from the generated files, is left out. What arrives is on the page a moment
later, without a restart.

It moves nothing, and the status bar says **how many commits** the vault is behind; a click on that field says **why**
the hub leaves it there and **when** the server answered last, while

- a file of the vault is changed, or new and not committed (ignored files do not count),
- commits made here do not go upon those of the server cleanly: a conflict, a merge among them, or a commit that cannot
  be signed. Nothing has changed then, and the hub never stashes or forces,
- another branch is checked out, a rebase, merge or the like is under way, or another git holds the index,
- git refuses the step (for example because it would replace an ignored file).

The rows of figures the hub itself writes (`_Telemetry/history/*.jsonl`) do not count as changed files: they are brought
together with those of the server line by line, and no row that exists only here is dropped. When the server cannot be
reached the notice says that the state is **not known**; a vault that is current shows no notice.

On a workstation (`NVIM_MACHINE_ROLE` is anything but empty or `default`) and in a vault whose folder or repository has
`tricentis` in its name, the hub only looks and says it. A vault without git or without `origin`, the web variant and
the phone page know nothing of all this. How git is started: [docs/SECURITY.md](docs/SECURITY.md).

## Look at the current state

`tools/dev-hub.ps1` builds this checkout (UI, then the hub with the interface embedded) and runs the hub from
`target/` against the local `tasks.nvim`, `lib.nvim` and vault checkouts. It installs nothing. Run it in a normal
terminal: `.\tools\dev-hub.ps1` (until Ctrl-C), `-Background` (start and open the browser), `-NoBuild`, `-Release`,
`-Vault <dir>`.

`.\tools\dev-hub.ps1 -Release -Measure` measures instead: it runs `tools/measure-hub.py`, which starts a hub of its
own on a free port (the installed hub is left alone), times the start, the snapshot, the search and the task detail on
your vault and prints a report. The numbers of this machine and how to read them:
[docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Layout

```
crates/tasks-hub/   the routes, the engine calls and the program of the tasks hub (lib + bin)
crates/tasks-app/   the window of its own (Tauri) around the page of the hub
crates/hub-testkit/ the fake tasks engine and the tests that need a process or a socket
e2e/fixture/vault   synthetic vault (no real data), made by tools/make-fixture-vault.lua
docs/SECURITY.md    what the server checks, and what it does not
engine.lock         the tasks.nvim, lib.nvim and testing.nvim commits this is built against
ui/                 the browser interface (Svelte 5, Vite, TypeScript)
ui/probe/           the probe of the web variant: one HTML file run from file://, `pnpm probe` builds it
ui/src/web/         the web variant: the hub in the page, the vault folder, the way in (the Lua VM, the vim shim and the
                    worker come from appkit-web)
ui/web/             its Node side: the bundle of the Lua sources, the tests, the engine check page
```

The web variant (no install, no server: one HTML file opened from disk, the engine in the browser) is built here
and used as described under "In the browser, without installing". Its built files go to the public repository [tasks-web](https://github.com/WKDSteve/tasks-web).

- **The engine runs unchanged.** `ui/web/engine-bundle.mjs` takes the Lua sources of tasks.nvim and lib.nvim
  from the git objects of the commits in `engine.lock` (never the working tree), follows their requires with a
  small Lua lexer and drops the comments (the lines keep their numbers). The kit (`appkit-web/lua-vm`, `/vim-shim`) gives them the
  `vim` they use, on Lua 5.4 (wasmoon) instead of LuaJIT, with Neovim's own `vim.inspect`. The vault
  lies in the in-memory file system of the VM; no Lua is run from there (`dofile`, `loadfile`, `load` with the globals
  and the module search on disk are closed).
- **Same documents as nvim.** `pnpm web:test` runs the engine in Node. With `TASKS_WEB_COMPARE=1` (CI does)
  every read method must answer byte for byte as `nvim --headless -l scripts/tasks.lua call ...` on the same
  commits; only `generated_at` and `engine` may differ (`engine.nvim` is `web+Lua5.4`: no Neovim runs). That the
  shim by itself answers as nvim does is tested in appkit (`web-kit/test/shim-parity.lua`): a gap is closed there.
  A second vault of edge cases (`ui/web/edge-vault.mjs`, made in the test: CRLF, a byte order mark, heads that are no
  YAML, invalid bytes, text outside ASCII, numbers and dates that are none, a folder as a task, ties in the order, 180
  tasks) is compared the same way: every read method, every page of `list` and `finished`, and every open and
  finished task by its id. The documents are compared as text, so the bytes of the task with invalid UTF-8 are
  compared after both sides made U+FFFD of them.
- **In the browser.** `pnpm web:check -- --out=<tasks-web>/engine-check.html` builds one page that starts the
  engine in a classic worker from a blob (a module worker does not start from `file://`) on a synthetic vault.
  `pnpm probe -- --out=<tasks-web>/probe.html` builds the probe that checks whether a machine allows all this.
- **The vault folder.** `appkit-web/folder-files` reads a picked folder (`showDirectoryPicker`) into memory and
  puts it into the VM's file system (`FolderMount`); `ui/src/web/vault-files.ts` says which files count (`vaultSelection`). Names from the folder are untrusted: a separator, a NUL, a dot
  segment or `__proto__` never becomes a path; only `*.md` and, at the root, `areas.json`, `area-groups.json` and the marker
  `tasks-vault.json` are read, and of `_Telemetry/` nothing but the months of the history (see *Writing*); a folder with no area and no marker is refused on the first read (`NoAreasError`, as
  the Rust hub's `vault_empty`); hidden folders
  (`.git`) and `node_modules` are left out; a file over 4 MiB is skipped and reported; a folder over a budget
  (20 000 files, 256 MiB, 32 levels) is refused as a whole, because a vault read in part would show wrong data.
  `FolderMount.changes()` lists what the engine added, changed and removed since the load (for the write-back).
  `pnpm web:test` runs `web/vault-files.test.mjs` with a fake folder, so it needs no browser.
- **The hub in the page.** `ui/src/web/hub.ts` answers the routes of the Rust hub behind the `fetch` that
  `ui/src/lib/api.ts` takes: the same checks before the engine is asked (a plain query, `<area>/<slug>`, an area
  name, one of five sorts), an engine refusal with its code and the HTTP status the Rust hub gives it, the digest of
  the snapshot as its tag (304), the `hub.areas` envelope with the class of each area (from the `areas.json` of
  the folder, see *Data classes and the cache*), `hub.enums`, the check job. There is no session and no token. `ops` writes (see
  *Writing* below); `open` and the vault routes answer a refusal (`not_available`); `search` (`ui/src/web/search.ts`) reads the task
  texts once through the engine's `bodies` (kept until the vault is read again) and ranks and marks matches as the
  Rust hub does; `partial` is true only when the texts exceed 64 MiB. In the web mode the page hides what needs the
  machine ("open in Neovim", "show vault folder", attaching a screenshot), and "About" (called
  *About tasks-web* there; *Help > Versions* lists the app, the kit and the engine with their commits) names the engine in the browser, by the commit of `engine.lock` it was packed from (a page has
  no git to ask), and no version while none was given. `web/hub.test.mjs` runs it over a stand-in for the engine.
- **The page and the worker.** The worker and the page's side of it are the kit's (`appkit-web/lua-worker`, `/lua-client`):
  `WorkerClient` matches each question to its answer by an id (`init`, `mount`, `call`, `changes`). `ui/src/web/engine.ts`
  says where this engine is asked, `createBrowserHub` (`ui/src/web/client.ts`) joins the client to the hub. The
  worker mounts a vault with `mount` (a new mount replaces the old one; a path that is not plain, or a root that is
  not an absolute folder in the VM, is refused and leaves the vault that is there; one that stops half way leaves none,
  so nothing reads as removed). A worker whose script does not run ends `init` with an error. `web/worker-client.test.mjs`
  runs the real engine in an in-process worker (it needs `wasmoon` and the engine checkouts, like
  `web/engine.test.mjs`).
- **The way in.** `ui/src/web/entry.ts` is a small state machine (starting, unsupported, choose, opening, open) behind
  `ui/src/web/WebEntry.svelte`: "Choose folder" calls `showDirectoryPicker({ id, mode: 'readwrite' })`, the folders
  used before (their handles in the IndexedDB `tasks-web`, five at most, `ui/src/web/folder.ts` over `appkit-web/folder`)
  are listed with the permission each
  has now. After a restart of the browser the permission is `prompt`: the click on "Allow access" asks for it again
  and nothing else comes before that call, because the browser grants it only inside a click. A cancelled or refused
  picker (a policy of the organisation), a folder that is gone and a folder over the budget come back to the start
  page with their reason; a browser without the API, or a page that is not a secure context, is told so and offers
  no picker. `web/entry.test.mjs` and `src/web/WebEntry.test.ts` run it without a browser.
- **A repository on GitHub.** *GitHub …* on the start page reads a vault out of a repository without a clone, **read
  only**: `ui/src/web/GithubEntry.svelte` (the picker of `appkit-ui`) over `ui/src/web/github-vault.ts` (a folder in
  memory, `appkit-web/github-folder`). It needs a token of GitHub: the button opens GitHub's page for a new fine-grained
  one with the right *Contents: read* filled in. The token is kept in the memory of the page and nowhere else, so it is
  typed again after a reload, and so is the choice. The page shows the newest commit of the default branch as it was when
  it was opened; who claims a task is not shown, because claims are kept in the git folder. **The limit:** the CSP of the
  page cannot change while it runs, so it allows `https://api.github.com` from the start. That nothing is asked before the
  click and a token is held by the page's own code, not by the browser; `ui/e2e-web/github.spec.ts` and the test that
  ends every other flow without a request check it.
- **Switching vaults.** `ui/src/web/vault-switch.ts`: the menu Project lists the folders used before (`FolderVaults`,
  the access of each read with `permissionOf`). A click asks for a dropped access inside itself (`grantAccess`), puts
  the id of the folder (only the id) into the tab's `sessionStorage` (`tasks-web.switch-to`) and loads the page again
  without the fragment; the way in takes the id out once and opens that folder without a click while the access is
  still granted (otherwise it waits on the start page). A fresh page means a fresh engine: nothing of the vault that was
  left goes along. Filter, order, view, the task open in it, the named lists, the folded groups, the order of the graph,
  the palette's ranking, the pinned tabs and the start view are kept in `localStorage` per folder (`<key>@<folder id>`, `vaultPrefs`; a
  folder the browser could not remember under `-`). What the page kept before under the plain keys goes once to the
  first vault opened after the update, and the plain keys go. Forgetting a folder drops them with its list cache. Nothing of a vault's files is
  kept for the switch, only the handles (IndexedDB `tasks-web`) and the id. Refused while a change is written, also
  when one began while the browser asked for the folder.
  `onVaultOpened` is the place for what hangs on a vault besides its files (the calendars shown with it, a task of its
  own): it is told of every vault the page opens. `web/vault-switch.test.mjs`, `web/entry.test.mjs` and
  `ui/e2e-web/vaults.spec.ts` (two fake folders, switching there and back, the access asked once after a restart).
- **Writing.** A request of `ops` goes through the engine, which changes its copy of the vault in the VM; the files
  it changed, added or removed are then written to the folder (`ui/src/web/vault-session.ts`, `appkit-web/write-back`; what the vault refuses besides:
  `ui/src/web/write-back.ts`).
  Nothing is written over something the page has not seen: every file the change touches must still have the time,
  the size and the content it had when the page read it (SHA-256), and a new file must not exist. Any difference is a
  conflict: nothing is written, the answer is HTTP 409, the page reads the folder again and shows what is on the
  disk, and a retry works on that. The same look is taken once more right before each file is written, removed or
  moved, and before a new file is made; a change found then is also a conflict, and what had been written is taken
  back. A file is written through `createWritable`, which the browser commits atomically on close, so a file is
  never half written; every file written is read back and compared. A failure in the middle takes back what was done
  (and says by name what it could not), and leaves alone what another program saved or made there since. A new name
  Windows cannot hold (`nul.md`, `a:b.md`, a dot at the end) is refused before anything is written. Requests run one at a time, and a read waits for a write that is under way.
  The page asks the browser to confirm closing while a write is under way. **Limits:** the File System Access API has
  no compare-and-swap, so a program that changes a file in the milliseconds between the last look and the write
  still wins silently; a write of several files is not atomic as a whole (closing the tab in the middle, or a crash,
  can leave a task both in the roadmap and the Backlog; the next session sees that as a normal state); a folder task
  that holds files the page does not read (an image) is not moved by halves but refused; the clipboard attach is not
  available. While the reader skipped a file (over 4 MiB, unreadable, a name that is not plain) the page does not
  write, because the engine cannot see that file and would rebuild the generated index without it; a dry run still
  works. **The history of the figures** is apart from that: of `_Telemetry/` the page reads and writes only the months of
  the two series (`history/<yyyy>-<mm>.jsonl` and `history/learn-<yyyy>-<mm>.jsonl`), 1 MiB each and 8 MiB together, the
  newest first. A month over that, or one that cannot be read, is named in the history and left as it is; until it can be
  read again only the writing of the history is refused, never that of the tasks. The watcher is told what the page knows of the folder (the scan taken before the read, moved on only for
  the files the write touched), so a change from outside to any other file is still found and read.
  `web/write-back.test.mjs`, `web/vault-session.test.mjs` and `web/ops.test.mjs` run it on a fake folder (the last
  with the real engine); `ui/e2e-web/writes.spec.ts` in Chrome.
- **Reading again.** There is no server to say that a file changed. When the window gets the focus back, and every 30
  seconds, the page asks for the signature of the folder (`vaultStamps`: path, size and time of each file the
  reader would take, no content); if it differs, the vault is read again and the open event streams hear a `resync`
  (`watchFolder` of `appkit-web/watch`, `ui/src/web/hub.ts`).
- **Data classes and the cache.** The page reads the `areas.json` at the root of the folder the person chose
  (`ui/src/web/classes.ts`), in the two schemas of `crates/tasks-hub/src/classes.rs` and with its refusals, fail
  closed: an area the file does not name is `unclassified`, and so is every area when the file is missing, is not valid
  JSON, names a class that does not exist, has a field twice or any other fault of the Rust parser (the page parses
  as strictly as serde_json: `1.0` is not a schema, a lone surrogate or a byte order mark refuses the file, and so
  does a file over 256 KiB). The page is the vault `main` of the file. The Rust hub keeps the file in its config
  folder, outside the vault; here it is in the vault, so a change to it that arrives with a pull counts (see
  `docs/SECURITY.md`). The classes are read with the folder and replaced together with the engine's copy of it; when the
  watcher or a conflict makes the page read the folder again and the decisions changed, the hub sends a `classes`
  event and the app asks for the areas again (a read that fails leaves no class at all). The list cache is the one of
  the hub-based page (`ui/src/lib/cache.ts`, rule WEB-17, unchanged): only public and internal areas reach IndexedDB,
  and the tab keeps its session (a word, not a secret: there is no server) in `sessionStorage`. Because the engine's `vault.id` is the same for every
  folder, `ui/src/web/scoped-cache.ts` (over `appkit-web/folder-cache`) keeps the list of one folder only, named by the id of the folders used before,
  and reads it back only while every area in it is still released; a folder the browser could not remember keeps no
  list. `web/classes.test.mjs` runs 156 cases (`web/classes-cases.mjs`: the cases of the Rust tests and the edges where
  a browser's JSON differs from serde's) that were checked against `classes.rs` itself; `ui/e2e-web/classes.spec.ts`
  watches IndexedDB for every write the page makes. **Open:** a file that cannot be used only shows as "everything is
  unclassified"; the page does not yet say why.
- **One file.** `pnpm web:build` runs `vite build --mode web` (`ui/src/main.web.ts`, one script, one style) and
  `web/pack.mjs` (the packer and the check are `appkit-web/pack` of appkit, this names the parts, the policy and the
  title), which writes `ui/dist-web/tasks.html` and `SHA256SUMS`: the script inline, the four
  parts of the engine (worker, WASM, Lua sources, vim shim), the style and the long texts (the documents, the reference
  of the engine, the emoji names) gzip-compressed as base64, and a policy as a meta tag
  (`default-src 'none'; connect-src https://api.github.com; worker-src blob:` and the like: nothing is loaded from
  outside, and one address can be asked, for a vault on GitHub). The build refuses a shell that loads something (a `src`, a `href`, a URL, a refresh, a stray script).
  `web/text-parts.mjs` takes the long texts out of the script; they are unpacked when Look up, the documentation or the
  choice of an emoji first asks for them, and a damaged part is said there while the rest of the page works on. The words
  of the page itself stay in the script, in both languages. A browser without `DecompressionStream` unpacks with
  `src/web/inflate.ts`. `text-parts.spec.ts` checks all of this and holds the size of the file to a budget.
  The style is put in before anything is drawn (`src/web/page-style.ts`). The head holds only the ground and the colour
  of the text, read out of `src/palette.css`: the first picture has its colours, and a damaged style is said in words
  (`first-picture.spec.ts`).
  `pnpm web:e2e` is a Playwright config of its own (`ui/playwright.web.config.ts`, tests in `ui/e2e-web/`; it needs
  `pnpm web:build` first, the system's Chrome and Playwright's Firefox and WebKit (`pnpm exec playwright install
  firefox webkit`, about 184 MiB; `--project=chrome` leaves them out), no hub, no engine checkout) that opens the built file from disk with a
  fake folder (`page.ts`: `fakePicker`, `disk`, `editOnDisk`; the fixture vault `e2e/fixture/vault` and the hostile
  tasks of `e2e/hub.ts`, the same as the hub-based `pnpm e2e`). `opens.spec.ts`: the file starts its engine in a
  worker, the tasks show, a change of a file shows after a focus event, the search, "About"; a positive test shows the
  policy does refuse a `fetch` and an image. `flows.spec.ts`: the overview and its tiles, the list and the detail, hostile
  titles and bodies as text, the search and its reset, the filters, the plan and its graph, the graph of a task, the
  check job, the board, accessibility (axe, light and dark, German). `writes.spec.ts`: create, `set`, `done`, the
  conflict. `classes.spec.ts`: what reaches IndexedDB. `floats.spec.ts`: a task of the list in its float (chosen before), the float
  moved and kept, a task detached into a window of the same file and the file opened at `#task=<id>`. Every test ends by holding the page to the two rules: no request
  and no violation of the policy. CI runs the project in `ci.yml` (after the build of the page) and in `web.yml` before
  the file is published. The workflow `web.yml`
  (after every green CI run of a push to `main`, on a tag `v*`, or by hand) builds, tests and commits `tasks.html` to the
  public repository `WKDSteve/tasks-web`: GitHub's machines build and test it, the self-hosted runner only checks the
  commit and the SHA-256 of the page and pushes with its own git credentials (no deploy key); it is opened there with
  `file:///.../tasks-web/tasks.html`. After a CI run it only moves forward (`tools/web-decide.mjs`): a commit the
  published one already contains (the last commit of `tasks.html` there names it) publishes nothing, and neither does one that
  changes nothing under `ui/` or in `engine.lock`. A tag or a start by hand publishes only a commit of `main` that is not
  older than the published one.
- The Node tests need `pnpm install` for wasmoon only where they start the engine (`web/engine.test.mjs`,
  `web/worker-client.test.mjs`); the pieces around it run on Node alone: Node strips the types itself.

What does not depend on tasks (the guard, pairing and sessions, the engine seam, the store, the
watcher, the search, installing, and the security matrix every app's hub must pass) is
[appkit](https://github.com/WKDSteve/appkit), taken by the tag named in `Cargo.toml`
(`[workspace.dependencies]`); `Cargo.lock` pins its commit and `tools/check-appkit-pin.py` checks
that the tag still names it. The page takes its shared parts from the same tag (`appkit-ui`, the
folder `ui-kit` of that repository, named in `ui/package.json` and pinned by `ui/pnpm-lock.yaml`):
the design tokens and base rules, the menu bar, the multi-select, the info button, the markdown
reader, the hint popup, the event-stream reader and the pairing code; the same check holds the two
pins to one commit. `ui/src/palette.css`, loaded after the kit's tokens, gives them the colours of
the app's icon; it is generated by the palette tool of the app icons and never edited here.

### The window of its own (`crates/tasks-app`)

`tasks-app` shows the page in a window of its own instead of a browser tab (Tauri 2, Windows first, Linux in the CI,
no macOS yet). It is a client of the hub: it starts the hub beside it, or the installed one, the way the Start menu
entry does (a hub that runs already is used), and the window is paired without a code by hand. A second start
focuses the open window; links to the web open in the browser; a task or view opened in a new window gets a window of
its own, signed in. It puts a symbol in the tray with the number of what waits for you (decisions for you and due
reminders). A global hotkey (and *New task* in the tray) brings up a quick "new task" over any other program: the
accelerator is `"shortcut"` in `config.json` (e.g. `"Ctrl+Alt+T"`, the default), the German modifier names `Strg` and
`Umschalt` are read too. There is no setup yet.
What it does and the answers of its first run in WebView2: [docs/SHELL.md](docs/SHELL.md).

```
cargo build -p tasks-hub -p tasks-app
target/debug/tasks-app            # or --smoke: exit 0 once the window is paired
```

**Installed beside the hub (Windows).** `tasks-desktop install` (and `scripts/build-install.ps1`, which builds both) puts the
shell next to the installed hub program, in `%LOCALAPPDATA%\tasks-desktop\bin`, when `tasks-app.exe` lies beside the
program that installs (the folder of a build, or a folder with both downloads of the rolling build; the downloaded
`tasks-app-windows-x86_64.exe` is installed as `tasks-app.exe`). Nothing about the Start menu link, the desktop link or the
login entry changes: they still name the hub program. The hub program starts the shell:

- the Start menu link, a double click and `tasks-desktop open` open the **window of the shell** instead of a browser tab;
- the login entry starts the hub and then the shell with `--background`: **the tray with the number, no window**. *Open* in the
  menu of the tray (or a click on the symbol) opens the window; closing the window leaves the tray, and *Quit* in the menu
  ends the shell only: the hub keeps running, as it does when you close a browser tab. `tasks-desktop stop` ends the hub;
- no shell installed, or the shell **does not come up** (a broken file, no WebView2, it ends before its window
  stands, however late, or says nothing for 75 seconds): the
  page opens in the browser as it always did, and one line says why in `shell.log` of the config folder. Starting
  the shell never keeps the hub from starting, and no link or entry can end up pointing at a program that is not there;
- a second start finds the hub that runs (never a second hub) and the shell that runs (it comes to the front; the login's
  start brings no window forward);
- the way back: `"page_in_browser": true` in `config.json` opens the page in the browser (and the login starts no tray)
  while the shell stays installed;
- the shell is looked for at one fixed place, the folder of the installed hub program, never on `PATH` or in the working
  folder, and only when the hub that runs is the installed one (a build in the repository opens the browser as before);
- `install` takes only the shell the hub was built with: `scripts/build-install.ps1` builds the shell first and puts its
  SHA-256 into the hub. Any other file of that name, an older build or a stray download, is not installed, and `install`
  says so; a hub built without a shell installs none;
- `install` without a shell beside it leaves an installed shell as it is. A shell that runs holds its file: it is moved
  aside and replaced when Windows allows that, and **the old one runs on until you end it** with *Quit* in its tray menu
  (`install` says so); else the old one stays and `install` says that (end it from the tray, install again). `uninstall` removes the shell with the hub (not while it runs: it says so); `--purge-settings` removes
  `shell.log` among the settings, the vault is never touched;
- `update` from the hub button or `hub-desktop update` loads only the hub program: an installed shell stays as it is and works with
  the newer hub (the page comes from the hub), a tray number needs a hub that has `GET /api/tasks/badge`.

### The interface

```
cd ui
pnpm install --frozen-lockfile
pnpm build        # ui/dist
pnpm check && pnpm test
```

`pnpm test` runs three kinds of test, all in one run of vitest (about 20 s):

| Kind | File | What it sees | For |
| --- | --- | --- | --- |
| Pure | `*.test.ts` | functions and the state of the page (`App` on a hub that answers from memory, `ui/src/lib/appDouble.ts`) | rules of the page, what a method sends and keeps |
| Drawn to text | `*.test.ts` with `render` of `svelte/server` | the markup of a component, once; **no `$effect` ever runs** | what is offered and what is not (a button, a text) |
| In a DOM | `*.dom.test.ts`, first line `// @vitest-environment jsdom`, `mount` and `flushSync` of `svelte` | a component with its effects running, over time: a state changes, the effects react, the DOM follows | logic that lives in an effect, and states that are hard to bring about in a browser test (a list from the cache that is older than what a link names) |

A DOM test is no browser: jsdom lays nothing out (no sizes, no scrolling, no CSS that takes effect) and draws
nothing, so what the eye, the keyboard order or axe judge stays with the browser tests below. The first one is
`ui/src/views/PlanView.dom.test.ts` (3 cases, about 0.2 s of test time, 5 s when run alone with its start). The
same kind of test is in appkit (`ui-kit/src/*.dom.test.ts`).

The interface is part of the binary: `build.rs` embeds `ui/dist`, so build
the interface first and the hub after (`pnpm build`, then `cargo build`). A
hub built without `ui/dist` shows a placeholder page. For work on the
interface `TASKS_HUB_UI_DIR=<folder>` serves a build from disk instead,
read once at start.

```
pnpm e2e          # the browser tests: needs target/debug/tasks-hub, the engine
                  # (TASKS_ENGINE_DIR, LIB_NVIM_DIR) and Chrome; nothing is downloaded
```

The Plan view (`g p`) groups the open tasks by stage, marks the critical path and
shows what the plan warns about (cycles, tasks that name the same file; in the side bar, under
*Warnings*); the engine did all the reckoning and the page only groups it. A plan is chosen in the side bar: the
stages, the phase counts and the warnings narrow to it (the choice is kept when the view
is left), while the state counts, the estimate and the critical path stay those of the
whole vault.

A plan can play into other plans, and a task into plans it does not belong to (`touches`, when the engine serves
it): never a membership, so neither counts in the stages or the progress of the plan it plays into. The page of a plan
names the plans it plays into and those that play into it (*Touched by*, with the number of open contributions; a chip
shows that plan), and lists the open tasks that play into it under its stages. The detail of a task chooses the plans
it plays into (*Plays into*, several; the plan of its own is not offered), the filter narrows by them as by tags, and
*Connections* has a mode *plans* that lists the plans others play into. An export leaves out a plan of an area that
may not leave.

Tasks are put into a plan from there: *Add tasks* in the head of a chosen plan, or the *+* of one of its phases, opens
a searchable choice of several open tasks (narrowed to the areas of the plan at first; a task of another plan or
project is marked and moved only after a question). One write sets `plan` (and `phase`) for all of them, each with the
version that was shown; what the engine refuses is listed task by task with its words, the rest stays, and the toast
can take it back. *New task in this plan* opens the capture form with the plan, the phase and the area filled in. The
page of a project offers the same for its own tasks and for each of its plans. In the detail and the capture form the
fields *Plan*, *Phase* and *Project* are chosen the same way, from the engine's lists, with *No
plan* and *Create a plan ...* (the new plan is made in the task's area and given to the task).

The choice *Compare* of the Plan view (kept over a reload) lays the open plans side by side in a table: tasks open
of all (and how many are held), progress, effort open with the range of the sizes and how many open tasks have no
effort, the rest of each plan's own critical path, how many weeks the rest would take at the pace of the last four weeks
(the best week and the average; none when nothing was finished in them), the value of its open tasks (the average of
those that carry one, their sum, how many carry none), the best prio among them, and the day a task of it was last
finished. When the target task of a plan has a due day, it stands below the weeks, and as a warning when the slow end
of that range lies after it. Every figure is the engine's `plan_compare` (rule WEB-13); the page only chooses the plans
(all, those of a project, those that name one of the chosen areas, those in one of the chosen states, or some picked)
and sorts them by a column (the choice is kept; the best prio first). A click on a plan opens it with its stages.

**Course of the plan.** A chosen plan shows how it grew: its tasks (dashed) and the finished ones (solid) for every day
since it began, as steps on one axis, each named at its end with its number; the gap between them is what is open. The
pointer, the arrow keys or a tap give the numbers of any day, and *The numbers as a table* lists the days on which one
changed. Counted are the tasks the plan has today, each from the day it joined the plan, which the engine reads from the
Git history of the vault; without one (always so in the web variant) from the day it was created, and the card says
which. It reads for up to a few seconds, so only the chosen plan is asked for, and again when its tasks change. Read
only; needs an engine with the capability `plan_history` (route `GET /api/tasks/plan_history`, not for a paired phone).

**Release.** A plan or project whose file names a release (`release: [lib.nvim@minor]`) shows each target with its state
as the engine finds it in the tags of the checkouts on this PC (`$REPOS_DIR/<repo>`): *open* (not finished), *tag due*
(finished, the tag is missing), *tagged* with the tag, or *not checked* (no checkout here; always so in the web variant),
and the tag to make next. With *Every task* chosen the Plan view lists every target that is not tagged yet, what is due first:
that is where a finished plan whose tag is missing shows. Read only; needs an engine with the capability `release_state`
(route `GET /api/tasks/release_state`, not for a paired phone).

The choice *Graph* of the Plan view (under *View options*, kept over a reload) draws the same tasks as a graph: the stages as rows, an arrow
from each task to the one that waits for it (solid for `blocked_by`, dashed for `after`, thick on the critical path),
the tasks of a cycle in a row of their own. The arrow keys walk the tasks; the dependencies stand once more as a table
under the picture, for a screen reader. The graph changes them too, each change one write of the engine on the version
shown, undone from the message:

- **Focus.** `n` on a task draws only what it needs before it can start, `u` only what waits for it (the engine's
  `plan_for`, the list above the graph says the same); *Show the whole plan* gives the rest back.
- **Join.** A task dropped on another (the mouse, or a finger by the grip of the task) makes the other wait for it:
  into its `blocked_by`, or with `Alt` into its `after`. From the keys: `l` on the task, the arrow keys choose the one
  that is to wait, `Enter` sets it hard, `Alt`+`Enter` soft, `Escape` stops. The arrow to come is drawn dashed and said
  in words while it is chosen; a cycle is refused by the engine (`blocked-by-cycle`), in its words.
- **Remove or turn.** A click on an arrow (or `Tab` from a task to its arrows and `Enter`) opens a small menu: remove
  the dependency, make it soft or hard, open either task; `Delete` on an arrow removes it, and each row of the table
  has the same actions.
- **By phase.** In a plan with phases the rows can be its phases instead (*Rows by: Stage | Phase*, kept), one row per
  phase and one for the tasks without: a task dropped on the free space of another row, or `Alt` with the up or down
  key, moves into that phase (`phase`).
- **Order inside a row.** `Shift` with the left or right key, or a drag with `Shift` onto a task of the same row,
  moves a task inside its row: shown only, no file changes, kept for the plan in the browser (*Back to the order of
  the plan* forgets it).

**Projects** (an engine with the capability `projects`; without it the Plan view stays as described above). A project
is the level above plans: project, plan, task, and the steps of a task (its `## Plan` section) are its subtasks, shown
as `3/5` on its row, its card, in its detail and on the project page. A row of *Projects* in the side bar of the area *Plan* opens a
project's page: its goal (the target task), the engine's rollup (plans finished out of all, tasks finished out of all,
the days of effort still open, the parked plans), the tasks of the project itself, and its plans as cards grouped by
the project's stages (`phase_order`), each with its status, a bar of its finished tasks (asked of the engine per plan),
its open tasks and the next one (the first the engine counts as ready). A project that is the overview of others
(`includes`, capability `project_includes`) lists them on its page, each with its status and how far its learning paths
are, above them the engine's sum (a path below two of them counts once); a finished one is listed too, an id that is no
project is marked *unknown*, and each of them says which projects it is part of. Over a plan of a project the trail
"Project › Plan" leads back to its page. On the page a plan moves to another stage, leaves the project or joins it
(`plan_set`), and the project's status changes (`project_set`), each on the version of the file the snapshot shows
(`if_match`: a file changed meanwhile in the editor is a conflict, never overwritten); the engine judges each change (a
project or stage it does not know is refused in its words), and the message offers to take it back (the engine's
`inverse`, on the version the change left). A plan or the project that does not finish by itself (a plan without
tasks, a project with only parked plans) is finished by hand (`plan_close`, `project_close`): the engine is asked
first and the page says what would happen, or which tasks and plans still hold it open; there is no way back, and a
project the last plan takes with it is named. The plan view offers the same for the plan chosen in it
(*Finish the plan ...*), also for a plan that is in no project. A chosen plan and a project's page show the links
of the file (drawn as links, changed in the field above them with `plan_set`/`project_set`) and the files of its
folder, with the same buttons to attach as a task has; the first one makes the plain file a folder (capabilities
`plan_links`, `plan_assets`, tasks.nvim `ec53a8f` on). The head of the page switches to another project. The plan wizard makes a project too (`project_new`; **Learning template** gives it the layout of a learning project: goal and competence level, a *Lernpfade* section with the generated overview of its paths, rhythm, definition of done), and a plan can be made in a project and one of
its stages. The filter of the list has the field *Project*: the tasks of the project's plans and its own (the page
reads which plan belongs to which project from the snapshot). A saved view groups by *Project* too (read only, like
*Readiness*: a card is not dragged to another project; the group is named by the project's title, and a task stands in
the project of its plan or in its own), and a view made from the list keeps its project filter (`select.projects`;
an engine without the field leaves it out and the form says so). A finish that closes a project offers no undo
(reopening the task would leave the project closed). Not yet: the project bar in a timeline (the timeline view is not
built).

**Parked with a reason** (an engine with the capabilities `waits` and `waits_for`). A parked task may name what it
waits for from outside (`waits_for`, one word such as `mac`). The detail has the field *Waits for*: a reason parks the
task, an empty field takes the reason away, and another status takes it away too (the engine moves both; both at once
in one change is refused in its words). The overview has the block *Parked*: one line per reason with the number of
its tasks and their areas, the parked tasks without a reason, and those whose reason is no key (the engine counts it,
`GET /api/tasks/waits`). A reason opens its tasks in the list, as does the filter field *Waits for* (with *none* for the
ones parked without a reason). *Bring all back …* names the number and the areas first; only the confirmation sets
every task of the reason to open, each on the version shown, in one request that the message takes back together.

**Routines** (an engine with the capability `repeat`). A task may repeat every N days, weeks, months or years
(`repeat: 8w`). The detail has the field *Repeats* (the engine judges the interval and refuses anything else in its
words; an empty field ends the routine) and, for a routine, *Next round from*: the day the round is finished (the
default) or its due date (a fixed rhythm). The finish dialog says when the next round is due (`next_round` of the
engine's preview); finishing writes the next round as a new task that is not offered before its start day, and the
tile *Next task* says how many ready tasks the engine left for later (`later` of `next`).
With the capability `rounds` the detail of a routine lists its *Earlier rounds*, newest first: the day each was
finished, its due date, how it ended and its commits (the engine finds them in the Backlog by the routine's name).
Discarding a routine ends it, so no further round comes: the detail says so beside *Discard* and asks once more, with
the interval, before anything is written.
With the capability `repeat_steps` a routine may be a **ladder** of growing intervals (`repeat: 1w,4w,12w`): each round
takes the next interval, and the last round ends the routine. *Repeats* takes such a ladder and says the round the task
is at (*round 2 of 3*, `repeat_step`); the finish dialog of the last round says that the routine ends instead of naming a
next round (`ends_routine`), and *Discard* names the ladder and its round. A routine may also **start once something is
finished** (`repeat_after`: a task, a learning path or a point of one): until then it has no due date, and the detail
says what it waits for, with a link to that task or to the view of the paths. Finishing it (a task, a point set to done,
a path closed) gives the routine its first due date; the message after the write says so (*A routine starts: …, due
…*, `routines_started`), and such a write offers no *Undo* (taking the finish back would leave the routine started). A
paired phone is given the ladder and its round, and what a routine waits for only when that is of a released area.

The interface can create a task (`c`, or the Project menu), change status,
priority, who, kind, effort, value and tags in the detail, tick a step of the plan section and add a dated line to the notes (the box of a step shows what the file says; a click asks the engine first), attach something to a task (three buttons in the detail, see *Attaching* below; or *Attach once it is made* in the new-task form: files from this computer and the image on the clipboard of the machine the hub runs on, else its newest screenshot, sent after the task is made; the detail then shows the link to put into the text),
change several marked
tasks at once (also effort, reminder and tags: added or taken off for each task) (`x` or the box marks, the choice in the bar is applied with a button,
and a filter that hides a task also takes its mark; one batch, each task with the version that
was shown, so a task changed meanwhile fails alone), move the marked tasks to another area
(one dry run first says per task its new id, how many places follow, a taken slug and a change of the data class;
the button then moves those that can go in one batch, a task that names another marked one first; marks and selection
follow the new ids, and undo moves them back; at most 50 in one batch, as a move rewrites several files and one engine call has 30 s), undo that, see the tasks as a board (a column for each status, the cards in the
engine's order; a card is dragged to another column to set its status or among
the cards of its priority to reorder, or moved with `Shift` and `j` `k` `h` `l`; `g b` opens
the board; the order holds inside one priority and one stage only, which the board says), sort the tasks that lack a priority, an effort or a who in the inbox (`g i`: `j` `k` move, `1` `2` `3` set the priority, `a` `s` `d` `f` the effort XS S M L and `Shift`+`f` XL, `m` `p` `i` the who me, pair and cdx, `u` takes the last change back; one key is one change the engine judges; a key of the board or the inbox pressed while a change is still being saved is refused with "Still saving" and not kept for later: press it again), check the vault in the background (the Check dialog from the list or the palette: the engine reads every task file and applies its rules while the page goes on; the findings come with the task each is about, with a flag on its row and a section in its detail, and a check made for an older state of the vault shows none), ask what a task needs before it can start, or what waits for it (the detail's button or the palette: the Plan view then lists the tasks by their distance, with the engine's edges, the critical path and the cycles; the arrow keys move between them, and the list is the form for the keyboard and a screen reader), set effort and value of many tasks side by side in the estimate matrix (`e` in the list, on the marked tasks or the shown ones: the sum, its range and how many tasks have an effort or a value are the engine's, asked again for what you chose; nothing is written before Apply, which is one batch with only the cells that differ), make a plan with a wizard (a title and an area are enough; the engine names the
plan in a dry run while you type, tells a name that is taken and refuses what is not a plan; a refused phase is
marked at its chip with the engine's reason, and its suggestion (`einführung` gives `einfuehrung`) is one click away;
*Create target task* makes the last task of the plan together with it, in one request, in the plan and its last phase;
links and files to attach can be given at once, the files go to the plan's folder once it is made),
add a step to a task's plan, or make a task of a step or of the line of a note (it opens *New task* with that title), find an action or a task in the command palette (`Ctrl`+`K`: a few letters in order are enough, what you chose before comes first; it changes the status or priority of the selected task, goes to a view, and more), finish a task after a preview of
what it does, and set a reminder (a date on which a task comes back on the
Today page; also when finishing; *Remind at* gives it a time of day of its own, `remind_at`, so it is told at that time
instead of in the day's one notice); the engine makes every change. The interface lists the vault in the engine's own order (it
never sorts), shows a task with its steps and its text (as text only) docked beside the list, or in a float over it (a click on a row, or
`o` on the selected one; the overview and the plan open it the same way; see *An open task* below), in which the text fields each take a line of
their own, the summary has several lines (it is kept as one line: a line break becomes a space) and *Done* stands large
in the lower right corner; the float and the other dialogs are moved by their title or the handle ✥, sized by the
grip in their lower right corner (or by the arrow keys on the handle, with `Shift` for the size; `Home` puts them back)
and keep place and size per kind in the browser, always inside the window; the float's button ⧉ opens the task in a
window of its own (the same page at `#task=<id>`, paired by the session of the tab; in the web variant the new window
asks for the folder again, a folder used before is one click; the hub gives one session at most four live event
streams, so from the fifth window of one tab on the bar says *not live: too many windows*: such a window is read again
when it gets the focus and goes live once another window of the tab is closed: when it gets the focus, or by itself
within half a minute),
follows the hub's event stream and asks for a scan when the window gets the
focus back. The numbers of the overview on the Today page (ready, doing, blocked, with value) are buttons: a click opens the tasks behind the number, as a list or cut up by priority, area, plan or (for blocked) the task they wait on, a page of fifty at a time; the key `v` on a number walks the views and the choice is kept for each number. The Vaults menu chooses which vault the hub reads (the list is in `config.json`), and its dialog gives a vault whose folder moved its new folder (*Change folder*: nothing is moved or copied, the hub reads the vault from there without a new start); Options holds the language, the theme and the settings; one of them, "Save fields with a button", holds the changes of a task's fields in the detail until Save (or Ctrl+S) writes them in one go, against the version of the file they were made on (a change made meanwhile goes to the refused changes, not over it), where otherwise each field is written as soon as it changes. Help says what this build is (version, the commit of a rolling build, platform, the version and commit of the engine that answers, and the commits `engine.lock` pins, so that two installations can be told apart) and prepares a problem report out of those words and nothing else: no path, no vault, no name; the form opens in the browser and you send it yourself, the app sends nothing. German and English, light and dark.

#### Order, lists, views, export and moving by drag

- **Order.** The list can be shown in an order of the engine (the choice *Order* under *View options* at the end of the tabs, in three groups: *Plan and value* with plan order, priority then effort, severity, most used, value for effort; *Date* with due date, newest created first, oldest created first, last changed, longest unchanged, next reminder; *Title* with title A–Z). Each order has a hint, and with an order by a date each row shows that date (*Created 2026-11-05*), so the order can be seen; a task without the date comes last. The page asks the engine for the ids in that order in one call (`GET /api/tasks/order`) and lays the tasks it holds along them; it never sorts by itself. The choice is kept (also in a saved list and as the default in *Options > Defaults ...*, grouped the same way), and a word the engine refuses puts the plan order back with a message.
- **An x in a choice.** A choice of the filter that has something chosen (*Areas*, *Status*, *Who*, the fields under *More filters*, *Updated*, *Reminder* and the bounds of a range) shows an x inside it: one click takes that one choice away without opening it, as do Delete and Backspace on it; *Reset all filters* still clears them all at once. The choices are the kit's (`MultiSelect`, `ClearSelect` of appkit-ui).
- **Hiding a tag, and the acceptance lists.** *More filters > Without tag* hides every task that carries one of the tags chosen there (a task with no tag stays). A tag is never chosen and hidden at once: choosing it under *Tags* (the side bar of *Tasks*; *Tag* under *More filters* elsewhere) takes it out of *Without tag*, and the other way round. The switch *Hide acceptance lists* in the filter row hides the tasks tagged `needs-live-test` (acceptance lists, checked by hand); it is there while a task carries that tag and is off as the page comes. Whatever is hidden stands as a chip *without <tag>* below the bar (a click on its x shows the tasks again), counts in the areas' numbers and is kept like the rest of the filter: in the address, the history and this browser. A saved view cannot keep it yet (the engine's view selects by tags, it does not exclude): making a view from such a filter leaves it out and the form says so. A named list of the engine with `not_tag` sets *Without tag* the same way.
- **Conflict copies.** When a sync service has left conflict copies of files of the vault (tasks, plans, projects, meetings, finished tasks), a line over every view names up to five of them and the file each was made of (engine capability `snapshot_sync_conflicts`); the check of the menu *Review* says what to do. A phone is not told.
- **Plans on Today.** The tile *Plans* (engine capability `plan_compare`) lists the plans that still have open tasks, the one closest to its end first, each with its bar, the tasks done of all, and its first two ready tasks; from 90 % on a plan is marked *almost done*. A plan opens in the plan view (*Plan > Comparison* sorts and filters all of them by progress, area and status), a task in its detail. The area filter of the page holds here too. Like the other tiles it can be moved and put away.
- **Claims.** A task somebody works on now (a claim of `claim` in Neovim, the CLI or an agent; capability `claims`) carries a mark in the list, on the board and in the detail: *mine* for a claim under the name set in *Options > Behaviour ...* (*My name for claims*, kept in this browser; without one every claim is somebody else's), else the name of who holds it, with until when in the hint. The hint also names the machine, and the detail says the whole of what the claim knows (engine capability `claim_place`): who, the machine and its role, repository, worktree and branch, until when in local time (UTC in its hint), the machine that runs the work when it is another one, the chat of Claude with *Copy command* (`claude --resume <id>`, to go on with it in a terminal of that machine), and the address when the claim was asked to keep it; what an older claim does not say is left out. An expired claim is none (the engine says so in `claim.expired`; the page compares no times). The filter *Claimed* under *More filters* keeps the tasks claimed by me, by somebody else or by nobody; like the other further filters it is no part of a saved view (saving says so). A task a valid claim holds shows as *doing* (the engine's rule: `claim` writes no status into the file, the claim is the sign; a *decision* stays one): its status in the row, the status filter, the column of the board, the numbers *doing* of Today and the statistics go by it, and the detail names the status of the file beside it (*file: open*). What the page writes stays the file's status; a claimed card is not moved out of *doing* on the board (only to *decision*), the page says who holds it. The page claims too: *Claim* in the detail, in the context menu of a task and, switched on in *Options > Lists ...*, at the end of a row takes the task under the name for claims, and gives back a claim of that name; *Renew the claim* in the detail lets an own claim end four hours from now; a task the page holds itself is finished as any other; without a name it says where to set it, and a claim of somebody else is never passed over: the page names its holder and its end and sends nothing. A phone shows a claimed task as *doing* too and, opened, who works on it, on which machine, where and until when (never the address of the machine or the id of the chat); it does not claim. The page opened from a file goes by the folder that was chosen: in a vault without git it reads and writes `.claims/` as the app does; in the main checkout of a git clone it shows the claims (they are in `.git/.claims`, the only thing it reads there) and holds a task somebody else claimed against changes, but takes and gives back none, as it never writes into the git folder; in a linked git worktree they are outside the chosen folder, and the detail says that they are not to be seen here. A claim made in the page names no machine. Where the vault shares its claims over `origin` (`claims.json`, engine capability `claims_refresh`), the hub asks for those of other machines while the page is looked at: every three minutes, and when the window gets the focus back. The detail says how old they are and whether `origin` answers; once they are older than ten minutes, or were never known, a line over every view says so.
- **Marker file.** A vault may hold a `tasks-vault.json` in its folder that says it is a vault of tasks.nvim. *Manage
  vaults* then shows *tasks-Vault, layout 1* beside the vault that is read, and the Info dialog says the same. A file with
  a mistake, or of a newer tasks.nvim, stops the vault, also when it is changed while the app is open: the page shows the
  engine's reason and *Read the vault again* for after the repair. A vault without the file works as before.
- **Per vault.** The title of the tab, and of the window of the desktop app, names the folder of the vault it shows (`Tasks - tasks-vault`), so two open vaults are told apart. With several vaults in the hub, this browser keeps for each of them on its own: the view the page was left on and the saved view open in it, the filter, the order, the folded groups, the order inside the plan graph, the pinned tabs, what the palette ranks first, and the defaults (`localStorage`, `<key>@<vault>`, `ui/src/lib/hubPrefs.ts`); the saved filters and the entries of the minutes not written yet were kept per vault before. A switch opens the other vault as it was left there. What was kept for all vaults before goes to the first vault read after the update. Language, theme, columns, sizes and the choices of the tile *Today* are yours and the same in every vault. The page does not wait for the hub to say which vault it reads: it starts with the one of the last time and reads the values again when the hub names another. With two pages of the app open in one browser, a saved filter and the choices of the calendar and Worktime (the grid, the length of the lunch break, the mark before the length, the layer *Time*, the calendars of other programs that are hidden) show in the other page at once, and neither page takes back what the other chose.
- **Defaults.** *Options > Defaults ...* (a tab of the options) says where the page starts and what it shows without a choice of your own: the view it opens on (the one it was left on, or always the same; an address that names a view still wins), the order of the list, and a default filter (the filter shown now, taken over with a button). The page starts with the order and filter used last, or with the defaults when there are none or when you tick *Start with the default order and filter every time*. *Order and filter back to the defaults* sets them now; *Layout of the views* puts back, one view at a time, what each view keeps of its own: the list (the widths of its columns, the size of its block), the plan (stages, graph or comparison, the rows and order of the graph, the sort of the comparison, folded stages), the statistics (the field and the order) and Today (the order, the hidden blocks and their sizes); a view as it came says so. *Reset everything ...* puts the defaults, the switches of the other tabs (counts in the choice of areas, short area names, saving fields with a button and the rest) and the layout of every view back as they came. A default filter made in another vault is not taken over. All of it stays in this browser, in the hub's page and the web variant alike.
- **Attaching.** The detail of a task has four buttons for it. (A fifth, *Cloud folder*, is described under "Cloud folders".) *Attach file* opens the file choice at once (a file dropped on the card does the same); *Video* offers *Upload a video* and *Record a video* (the camera, with the sound where the page may use the microphone; *Stop and attach* ends it, *Discard* throws it away); *Image* offers *Upload an image*, *Take a photo* (the camera), *Take a screenshot* (the browser asks which screen or window, one picture of it is taken) and *From the clipboard of the hub* (the image on the clipboard of the machine the hub runs on, else its newest screenshot). *Audio* offers *Audio file* (a recording or a dictation of this computer) and *Record with the microphone* (*Stop and attach* ends it; `assets/audio/`, tasks.nvim `53c694e` on; a file of type `audio/*` from *Attach file* goes there too). A meeting has the same buttons on its page. Everything goes through the hub to the engine, which files it by its kind below the task's folder: videos in `assets/videos/`, images in `assets/images/`, screenshots in `assets/screenshots/`, any other file in `assets/` itself (a file from *Attach file* or a drop is filed by what the browser says it is); the link shown afterwards names that path, and files attached before stay where they are. A recording is named by the time it was taken (`video-20261114-153012.webm`). The hub lets its page use the camera and the microphone (the `Permissions-Policy` of the guard says `camera=(self), microphone=(self)` for the desktop page, see `docs/SECURITY.md`), and the browser asks you before it hands out either: allow it for *Record a video* and *Take a photo*. A hub that does not allow it (an older one) shows both entries but they cannot be chosen and say why. A camera that is refused or missing is told, and nothing is attached. While a recording runs, the page shows its time, the sound level of the microphone (*without sound* when the camera records alone) and the size of the file by now; it asks whether the microphone is muted when no sound has arrived after five seconds, and says when the file comes near 100 MB, which GitHub refuses in a Git vault. While something is taken no other file is chosen, and a recording that ends by itself (the camera was unplugged) is attached, not lost. The folders of the kinds need an engine from tasks.nvim `b0413cc` on (the one `engine.lock` pins); a hub set by hand to an older engine refuses a video or an image, since that engine does not know the field. A file is at most 2 GiB (`upload_max_mb` in `config.json` changes that, in MiB) and of a known type (documents, data, archives, pictures, video, audio; the folder of its kind takes that kind only): a program, a script or a web page (`.exe`, `.bat`, `.html`, `.js`, ...) and a file with no ending are refused, as is a name with a control character. The web variant has the same buttons but *From the clipboard of the hub* (it has no hub machine; a picture is pasted with Ctrl+V in the area Lists instead): the file goes into the engine in the page and from there into the folder you chose, with the same rules of type and name (at most 256 MiB there, since the page holds it in memory).
- **An open task.** A task stands docked at the right of the view. The view stays usable: a click on another row, or `j` and `k` in the list and on the board, changes what is shown there, and it goes along between the list, the board and the saved views; in any other view it closes. `Escape` or its × closes it, the row stays chosen. Its width can be dragged and is kept per view. Where the page is narrower than 72rem it lies over the content as a drawer. *Float* at its head turns it into a window over the view, *Dock at the right* puts it back; what is typed and not written yet goes along, and the next task opens at the place chosen last. Its sections (*Fields*, *Open questions*, *Steps*, *Notes*, *Move or discard*, *Attachments*, *Connections*) fold by their heading; what is folded stays so for every task, in this browser, and the search of the browser opens a folded section it finds something in, where the browser can.
- **A list with its content.** *Inbox*, *Learning paths*, *Reports*, *Reference works* and *Look up* share one layout: the list at the left, what is chosen in it beside it, a text no wider than one reads. In a window narrower than 52rem (832 px at the usual size of the letters) there is one at a time: the list, and after a choice the content with *Back to the list* above it; the focus goes along, and back on the entry that was read. Side by side, the handle between the two hides the list and shows it again (each of these views remembers it, in this browser): room for the text while you read or work through a path.
- **A document on its own.** Above a learning path, a report, a reference work and an entry of *Look up*: *Open as a float* lays it over the page, wide and movable, and what you typed stays when it closes (Escape, *Close*); *Open in its own window* opens it alone, without the menu and the list, at an address a reload keeps (`#view=paths&path=<id>&alone=1`), and *Show the whole page* brings the rest back. The large view of a picture has *Open in its own window* too, except for an SVG.
- **Options.** The menu *Options* names the kinds of settings: *Language ...*, *Appearance ...* (colours, the names, counts, bands and filter of the areas, XP and levels), *Lists ...* (stripes, learning tasks, the actions of a row, the icons of the categories), *Behaviour ...* (keys, saving fields with a button, the question before finishing a task (off: *Done* finishes at once and the message offers *Undo*; a finish that closes a plan or a project, ticks steps or starts or ends a round of a routine has no way back and still asks, and so does one the engine cannot confirm), the name for claims, and in the page of the hub the start with the login, keeping the hub running and the AI functions), *Hub ...* (the state of the hub and its engine and *Restart engine*, see above), *Messages ...* and *Defaults ...*. Behind them, set apart and only where the page has them, stand *Engine variables ...*, *Reading places ...*, *Mail account ...*, *Calendar address ...* and *Time types ...*. Each opens the options on its tab, one float for all of them (the palette has the tabs too: *Options: Lists ...*). It lies over the page and does not lock it: a change shows at once behind it, another view can be opened meanwhile, it is moved by its head and keeps its place, and in a narrow window it is a sheet at the lower edge. Every switch stands in one tab only, the arrow keys walk the tabs, `Escape` or the x closes. The switches count at once (the start with the login and keeping the hub running are settings of the hub, the rest is kept in this browser); the variables, the reading places, the mail account and the types are forms with *Save* and *Discard*, and another tab or closing asks before something entered is lost. What belongs to one view is not here but behind its button *View options* at the end of the tabs: on *Today* which tiles are shown, and *Reset the order of the tiles*.
- **Recordings, timestamps and chapters.** A video or a sound below `assets/` of a task, a meeting or another container plays in the page: a link to it in the text (`[05:12](assets/videos/weekly.webm#t=312)`) is drawn as a button that opens the player at that second, over the page you go on reading and writing in. *Insert time* puts such a link with the running second where the caret stands in the text you are writing (behind a selection, which stays; without a text it says so). Keys while the player has the focus: `Space` or `K` play and pause, `Left`/`Right` 5 seconds (with `Shift` 30), `Home`/`End`, `PageUp`/`PageDown` the chapter before and after, `Escape` closes the player alone. The chapters stand below the picture; a click goes there. *Chapter here* starts one at the running second, *Edit chapters* opens the list (time and title of each), *Save chapters* writes `<name>.chapters.vtt` beside the recording, a WebVTT file other players read too. Typed chapters that are not saved belong to the vault they were typed in: the vault is not switched while there are some, and after a switch made in another tab they are not written into the new one. When that file was changed meanwhile nothing is written, your list stays, and the player says so. The page holds the whole recording while it plays, so a very large one is refused with the advice to open the file itself; a kind the browser cannot decode is told as well. *Open in [takt](https://github.com/WKDSteve/takt)* plays a film there. Not on a paired phone. The web variant plays and writes the same from the chosen folder (Firefox and Safari only play, as they only read).
- **Look up.** *Documents › Look up* (`#view=lookup`, in the web variant too) is a page to search and read: the commands of the engine (one entry per `tasks` command, with its options; copy the command with one click), the engine's editor commands and workflows (`COMMANDS.md`, `WORKFLOWS.md`, cut at their headings) and the documents of this app. A search takes every word you type; the source narrows the list; a document is drawn from its Markdown (never as raw HTML) and *Plain text* shows it as written. Nothing is read from your machine unless you choose it: *Choose a folder ...* (Chrome, Edge, Firefox and Safari; Safari on an iPhone or iPad hands over no folder) reads the Markdown files of any folder of yours (your cheat sheets, use cases, workflows) into the page's memory, as one more source in the same search; nothing is uploaded, stored or written, a reload forgets it, and a folder is read down 8 levels, at most 1500 files of at most 512 kB and 16 MB in all (what was left out is said), never a dot folder or `node_modules`. Otherwise the texts are the build's. The command list is not kept by hand: the engine has no list of its commands as data, so `tools/gen-reference.py` freezes the text of `tasks --help` and the two documents at the commit of `engine.lock` into `ui/src/reference/`, and a test is red when that copy is older than the pinned engine (after a bump of `engine.lock`: `python tools/gen-reference.py --engine <checkout at the pin>`). The page is a chunk of its own, loaded when it is opened.
- **Messages.** What a write did (*Saved.*, an error, the way back with *Undo*) stands at the bottom right and goes away by itself after 5 seconds; *Options > Messages ...* sets the time (3 to 60 seconds) or keeps the messages until they are closed. An error message stays until it is closed while *Error messages stay until closed* is on (as it comes), so it is not missed; *Reset everything* puts both back. While the pointer is on a message or the focus is in it, it waits. *Help > Recent messages ...* (also in the palette) lists the last 20 messages with their time, the newest first, so one that went away unread can be read again; the list lives only while the page is open, and the way back (*Undo*) stays with the message at the bottom right.
- **Counts of the areas.** The choice *Areas* (in the side bar of *Tasks*, in the filter bar elsewhere) shows beside each area how many tasks the list would show with that area alone ticked, under the other filters as they are set (the page counts them from the list it holds; while that list is still the one kept in the browser, the choice says so). *Options > Appearance ... > Counts in the choice of the areas* switches them off, and the page keeps that.
- **Dates.** *Options > Appearance ... > Dates* chooses how the marks of a row and of a card show a date: as the vault writes it (*2026-12-04*, as it comes), as day, month and year (*04.12.2026*) or relative to today (*in 3 days*, *2 months ago*). The hint of a mark, the fields, the files and the exports keep the date as written; the engine still decides what is due or late.
- **Areas set apart in the list.** A list that shows several areas says which task is of which area. Where the order mixes the areas (the plan's order does), every row carries a narrow band in the colour of its area and the area's name before the title; the same area has the same colour everywhere, taken from its name (eight colours, so many areas share some: the name always stands beside the band). *By area* beside the order, under *View options*, keeps the tasks of each area together, in the chosen order inside each area: then every area has a head with its name and the number of its tasks, which stays at the top while its rows scroll and folds its rows away (a button, so it is reached with Tab and pressed with Enter; a task selected with `j`/`k` in a folded area shows the area again; folding an area takes the marks and the selection off its rows, so no key and no bulk change reaches a row nobody sees). The keys and the export of the list follow the rows as they stand. One area alone gets neither heads nor bands. *Options > Appearance ... > Separate areas in lists* switches both off (the list as it was), *Options > Lists ... > Zebra stripes in lists* puts every second row on a quieter ground (off as it comes). *Density of the rows* beside it sets the room above and below each row: *Compact* (more tasks in the window, a row stays at least 24 px high), *Normal* (as it comes) or *Roomy*. The page keeps all three; *Reset everything* in *Options > Defaults ...* puts them back.
- **The band beside the list.** The hits in the text under the list, the finished tasks under it and the inbox carry the same band where they show more than one area: a hit has the band and the area's name before its title, a finished task the band (its row names the area already), the inbox the band on the head of each area and on its rows. The plan and the links between areas do not: they are ordered by plan and by pair of areas already. *Options > Appearance ... > Separate areas in lists* switches it off everywhere.
- **Width of the content.** On a wide screen the tiles of *Today* and the cards of the statistics stand beside each other, as many as have room; a tile you sized, *Your day*, the bars of the areas and a table take the whole row. The views with short lines (acceptance, reminders, contacts, meetings, work order, next learning step, notes and sources) keep a reading width instead of stretching over the window.
- **Actions of a row.** A row of a list (the list itself, and the tasks behind a number of the overview) has a short bar of actions at its end. It is drawn only in the row under the pointer, the row with the focus (Tab then reaches its controls) and the selected row (on a touch screen: tap the row); the bar lies over the end of the row (its marks) and takes no width from it, so nothing moves under the pointer; a list narrower than about 830 px has no room for it and does not draw it: each row has a button *More* (`⋯`) there, always to be seen, which opens the context menu of the row with the same actions (*Finish ...*, *Move to another area*, *Open in Neovim*, the id, the claim, the status, the priority). As the page comes the bar holds one button, *Move to another area* (the engine is asked first, as with the key `m`). *Options > Lists ...* (*Actions at the end of a row*) switches more on, each for itself: a choice of the status, a choice of the priority (both written at once), *Finish* (with its preview), *Copy the id* and *Open in Neovim* (where the hub can start it). *Show them in every row, all the time* draws the bar in every row, beside its marks. The choice is kept in this browser and goes back with *Reset* in *Options > Defaults ...*.
- **Tags, quickly.** The context menu of a task (a right click, the menu key or Shift+F10, a long press on a touch screen; in the list, on the board, in the plan, the inbox and the views) has *Add tag ...* and *Remove tag ...*. *Add tag ...* opens a searchable choice of every tag the open tasks carry, with how many carry it; several can be ticked, and a word that is no tag yet is offered as *New tag: ...*. On a marked task it works on all the marked tasks at once (the heading says how many): one write, each task with the version that was shown, one message with *Undo*; a task that has the tag already is left alone, and what the engine refuses (a tag it does not take, a task changed meanwhile) is listed with its words. In the detail of a task the tags stand as chips under their field: a press on a chip shows *all with this tag* (the list, filtered by that tag alone), and the *+* beside them opens the same choice for that task. The command palette has an entry for every tag (`Tag: show all with ...`). A convention for tasks that can only be done on one machine: tag them `on-<machine>` (`on-workstation`, `on-ohana`), or `not-on-<machine>` for the ones that must never run there, and show all with that tag.
- **Recommended model.** A task may name the model that suits it (`model:`, a family such as `sonnet`, `opus` or `local`; engine capability `task_model`): a hint, nothing is refused for it. The detail shows it among the facts and sets or empties it; without one nothing is shown. The filter *Model* under *More filters* keeps the tasks of the chosen words, also those without a recommendation. A task handed to an agent says it, and with it the general rule of this machine about models where one is written (`~/.local/share/ai-family/model-rule.json`, or the file `AI_MODEL_RULE_FILE` names): the person's own words, to be applied.
- **New task.** `c` opens the form. Besides title, area and texts it takes, among others, *Tags*, *Category*, *Scope* (a word typed in *Other* that is no scope becomes a tag, and the message says so), *After*, *Plan*, *Phase*, *Due* and *Start* (a start after the due day is refused), the fields of `:Tasks new` in the editor. *Acceptance lines for this choice* offers the lines the engine has for kind, category and scope; the ticked ones open the Acceptance section. *Severity* is greyed out unless the task is a bug or of category bug or security.
- **Dates, category and severity.** The detail of a task sets *Due* and *Start* (an empty value takes one away), *Category*, *Scope* (boxes; *bug* stays ticked for a bug) and *Severity* (greyed out unless bug or security). A task past its due day carries a flag in the list and on the board (a parked one is not late). *Overdue only* in the filter keeps those (a saved view does not keep it), and the date filters take *Due date* and *Start date*.
- **Learning tasks.** A task done to learn and get better, not out of need, carries the category `learning` of the engine (*Category* in the detail, `category: [learning]` in the file; a tag `learning` counts as well). Such a task has the mark *learning* in the list and on the board. The filter of the list finds them like any category (*More filters > Category*). *Options > Lists ... > Hide learning tasks in the views and the overview* leaves them out of the saved views (a view that asks for the tag `learning` keeps them) and of the next tasks of the overview (for an agent, the alternatives); the list itself, the numbers of the overview and what waits for you keep them. An engine that can leave a category out (capability `next_not_category`) picks the next task of the overview without them, and the overview says how many it left out (*2 learning task(s) left out.*); with an older engine the next task stays the engine's answer, with a note when it is a learning task that is hidden. Off as the page comes, kept in this browser.
- **Area filter in the top bar.** *Options > Appearance ... > Area filter in the top bar* shows the choice of the areas, with its counts, at the right of the bar before the state of the connection, in every view; an option, off as it comes. It is the filter of the list (the same choice, kept in one place), which the board, the plan, the inbox, the calendar and the statistics follow already; off as it comes.
- **Area groups.** The area groups of the engine (`<vault>/area-groups.json` of tasks.nvim, e.g. `nvim` for every `*.nvim` area, `native` for the apps) stand first in the choice *Areas*, marked *(group)*, with their members in the tooltip and the count of their tasks beside them. A group ticked shows the tasks of all its member areas (together with other areas ticked: all of them), in the list, a saved view that names it and the finished tasks; a group that matches no area shows nothing. An area of the same name wins over a group. A change of the file reaches the page with the next snapshot (the hub watches it); a group is a filter, never the area a new task is put in.
- **Search.** The search box of the list has a button that empties it (there while it holds words; `Escape` in the box does the same, once an open hint of the box is closed by the first one) and keeps the focus in the box; *Clear all filters* takes the words away together with every chip, and is offered for words alone too. Under the tasks that hold the words in their text stand the *meetings* that do: in their title, their notes, their result or summary, or in the words of their transcript (`.vtt`, `.srt`, `.txt`, `.md` of the meeting's own folder, without the times and the speakers' tags; not a `.docx`, not a link). A press opens the page of the meeting. Of the filters only the areas apply to them. The meetings are read when somebody searches, so the first search after a change may take a moment. The web variant searches the title and the text of the meetings, not their transcripts.
- **Saved filters.** The whole filter shown - every part the address carries, the search words with it - and the order can be kept under a name (*Save filter ...* beside the saved ones, up to 50 per vault, in this browser only) and loaded again in whatever tab is open: the views of *Tasks* have the saved filters as rows of the side bar, the statistics, the plan, the calendars and the timeline have *Load filter* in their bar, the acceptance in the strip above it (also while nothing is on). The one shown can be deleted after a question; the command palette has an entry for each (`Load filter: <name>`), which loads it in the view that is open. A filter saved before saved filters held the search words leaves the words typed as they are. They are kept in this browser, not in the vault: another machine, another browser, the web variant (`file://`) and the phone page each have their own. The lists of the engine (built in, saved with the editor, from its configuration) are offered next to them in a group of their own, read only: applying one lays its option words onto the filter, `readiness` is the page's own *State* choice (ready and decision, or waiting and stuck, as the engine means them) and `quick_win` is the engine's own figure of quick wins (also a filter of its own, *Quick wins only* under *More filters*); the words the page cannot say (`stale`, `blocked`, `unestimated`, an effort no task has) are named in a message instead of being left out in silence. Of the engine's `list_query` a list may name several areas or groups (`area = "streamtap,takt"`), an effort from a size on (`>=XL`, also in days, `>=5d`), missing fields (`missing = "prio,effort"`: a task without any of them, the filter *Missing* under *More filters*) and `group_by = "area"`: such a list opens *Statistics: Areas*, where *Sums per area* has its sums.
- **The areas, their tabs and the menu bar.** At the left stands the rail with the areas *Tasks*, *Plan*, *Review* (German *Prüfen*), *Office*, *Lists*, *Documents* and *Learning* (`g 1` to `g 7`); the button at its foot folds it to the icons. The views of the area shown are the tabs above the content: *Tasks* has Today, List, Board and Inbox; *Plan* has Plan `g p`, Working order, Project tree `g t` and Connections `g c`; *Review* has Acceptance, Decisions, *Statistics* `g s` (one page with the inner tabs Overview, Areas, History and Figures; see *Statistics* below), Machines and Finished `g d`; *Office* has *Time* (one page with the inner tabs Calendar, Task calendar and Timeline), Meetings, Worktime, Reminders and Contacts; *Documents* has Reports, Reference works and *Look up*; *Learning* the views of the learning plans. What is rarely needed stands behind the button *More views* beside the tabs (in *Tasks* the *Saved views*, Repos and Repo status) and is the last tab while it is shown. An area opens on the view you left there. A view the engine does not serve or the variant does not have (no *Repo status* in the web variant) is left out, not greyed, and so is an area without a view. Every area and every tab is a link (`#view=<id>`, a new tab with a middle click), and the hint of a tab names the keys that go there while the single keys are on (*Key: g p*). At the end of the tabs stands the button that makes what the tab shows: *New task*, *Create a plan*, *New meeting*, *New contact*, *New list*; the import and the export of contacts stand behind the button beside it. The menu bar holds actions only: *Work* (create, find, edit), *Project* (the vault, the plan and the export of the view shown), *Options* and *Help*. *Options* holds the tabs of the options (see *Options* above). `F6` goes from one part of the window to the next (bar, rail, tabs, content).
- **The side bar of an area.** Beside the views of *Tasks* stands a side bar with four sections: *Saved views* (a press opens one, the open one is marked), *Saved filters* (the page's own and the engine's, with saving and deleting), *Areas* and *Tags* (tick what the page shows; a long list has a field to narrow it, and once two tags are ticked you choose between any and all of them). They set the one filter of the page, so the filter bar of these views does not offer them a second time; what is on stands as a chip there as before. A section folds by its heading, and a folded *Areas* or *Tags* says how many are ticked. The bar is open at first beside the list, the inbox and the saved views, folded on the others; its button at the left end of the tabs opens it. Whether it is open is kept per view, its sections and its width as well, in this browser. In a narrow window it is a drawer over the view, which `Escape` closes. *Saved views* is missing with an engine that serves none. Beside the views of *Plan* stand *Plans* (*Every task* first), *Projects* and *Warnings*: a press on a plan or a project shows it in the tab *Plan*, from whichever tab of the area, and the one shown is marked; *Warnings*, folded at first with their number in the head, are those of the chosen plan. In *Review* the sections follow the view: the statistics have *Period* (of the history), *Cut up by* and *Areas* (of the filter), *Finished* and *Decisions* the period and the area they ask for (what is chosen is said in the view as well), *Acceptance* the areas; *Machines* and the short report have none. In *Office* the calendar, the task calendar and *Worktime* have a small *Month*: a day pressed there is where the view goes (its days are marked, one day takes Tab, the arrows go over the days and Page Up and Page Down over the months; turning the small month moves nothing else). The calendar has *Show* (meetings, calendar entries and of which type, study time) and *Participants* (and the place), *Meetings* and *Contacts* have *Narrow down*; the view says what is left out and shows everything again with one press. In *Lists* it holds the lists of the vault, in *Learning* the *Areas* every view of the learning follows. A window of one card of the statistics has no side bar, so its card keeps the choices it needs. A section with nothing in it is missing.
- **Views** (workflows and examples: [docs/VIEWS.md](docs/VIEWS.md)). The tab *Saved views* (`g v`, *Tasks › More views*, or `View: <name>` in the palette) shows the open tasks of a saved view in groups by a field: as columns side by side or as a list of sections that fold (with a count each). A view is a file of the vault (`<area>/ROADMAP/views/<slug>.md`), the same on every machine (one that a pull brings or changes is in the tab without a reload): *New view* makes one with a name, the area it is kept in, the field and the form (and, if you like, the filter of the list as what it selects); the name changes in place, the field and the form under *View options* at the end of the tabs, a fold is kept in the file, and every change - making and deleting included - can be taken back. A card dragged to another group - or moved with `Shift` and `h` `l` on it - writes the field the view is grouped by, on the version shown: for tags the tag it leaves goes and the one it enters comes (`Ctrl` while dragging, or `Shift`+`Alt` with `h` `l`, keeps the one it leaves); a marked card takes the other marked cards of the view with it, and what the engine refuses is said in its words. A card moved to another area (a view grouped by area) is a move of the file: as in the panel of the overview the engine is asked first and the dialog says what the move does (the new id, the places that follow, a taken name, a change of the data class); only the confirmation moves it, on the version shown. The derived fields (readiness) are not moved, and a matrix does not move the area. The board is the built-in view of the views (columns by status, with its order inside a priority, its runs and the strip for finishing): `g b`, its tab in *Tasks* and the palette show it, and it cannot be deleted. As a *matrix* a view has a row for every value of a second field and a column for every value of the first; a cell shows how many tasks have both, a click on the number lists them, and a card of that list dragged onto another cell - or moved with `Shift` and `h` `l` (column), `j` `k` (row) - writes both fields in one change. A right click - or the menu key, or `Shift`+`F10` - on a task of the list (its area), an area of the overview, the plan chosen in the Plan view or a group of a view opens *Open as a view*: the same tasks as columns or a list, or grouped by a field. Such a view is one to look with, not saved (nothing is written for a look); *Save as view* makes it a file of the vault. The palette has *View: group the list by ...* for the list as it is filtered. Which fields there are and the values of each are the engine's (`GET /api/tasks/groupings`); the engine writes the file and refuses a view that changed meanwhile.
- **Connections.** *Connections* in the tab *Plan* shows where the areas hang together (the engine's `tasks.links`; with `touches`, the mode *plans* shows which plans others play into): a matrix of the links per pair of areas, a net beside it (a line per pair, as thick as it has links and with the number on it; a line is a button that opens the pair, reached by the keys as a cell of the matrix is), and the list of the pairs with their links. A view can be grouped by *Connects areas* (`cross`, a field of the engine): a task stands under *touches several areas* when the links name it among those that touch two or more.
- **Project tree.** *Project tree* in the tab *Plan* (`g t`, an engine with `projects`) shows every project with its stages, plans and open tasks, opened and closed in place. The tree is one stop for `Tab`: `Up` and `Down` go from row to row, `Right` opens a row or goes to its first child, `Left` closes it or goes to its parent, `Home` and `End` go to the ends, and with the single-key shortcuts off typed letters go to the next name that starts with them. Enter or a click opens the page of the name. Learning projects are in the tab *Learning plans*.
- **Meetings.** *Office › Meetings* (`#view=meetings`) lists every meeting of the vault: *Today*, *This week* (to Sunday) and *Later* (a year ahead), the *Series* (one row for each, which opens its next occurrence) and the *Past* ones of the last 90 days; a past meeting with no minutes and no result is marked, a cancelled one is struck through. The search takes words of the title, the summary, the area or a tag (all of them); the side bar narrows by area, tag, participants and online only. A row opens the meeting page; `n` (outside a field) or *New meeting* makes one. The engine reads the meetings; the page only sorts them by day. With an engine that keeps series (`meeting_series`) the form of a new meeting sets *Repeat* (weekly, every 2 weeks, monthly), *Until* and *Exceptions*. The calendar marks the occurrences; one without a file yet is dotted and becomes a file on its first entry. The page of an occurrence offers *Cancel this occurrence* or, without a file, *Skip as exception*; the page of the series edits interval, end and exceptions (*Save series*). Where the recording of a call is a file of the meeting, the times of its transcript and the places in its summary (`[01:05](assets/audio/call.wav#t=65)`) open the player at that second.
- **Contacts.** *Office › Contacts* (`#view=contacts`) lists the people of the vault by name: what a person is (name, organisation and role, tags, area; never an address or a number), with a search (words of the name, organisation, role, tags, addresses and numbers; all of them) and, in the side bar, organisation, tag and area. A row opens the page of the contact: its data, the mail addresses and phone numbers as links (`mailto:` writes, `tel:` calls; the label names the person), the text and the notes. `n` (outside a field), *New contact* of the list or *New contact ...* of the tab makes one: a form with name, area, organisation, role, mail addresses and phone numbers (separated by commas), time zone, tags and, for a new contact, notes; the engine is asked for a dry run while you type and says which file it would make or why it would refuse (never with the value). *Change* writes only the keys you changed, on the version the form was opened on; if the file moved on meanwhile the change waits in the conflict center (with what is there now) and *Try again* writes it on the new version. *Delete* asks first and removes the file; Undo (the toast) makes it again with its fields and its text. A form you changed is not thrown away by Esc or a click beside it without asking. The dialogs close after a write so that the toast with Undo is not covered. With an engine that changes the text of a contact (capability `contact_text`), the form of an existing contact also holds its text and notes (*Text and notes*, the notes section included) and saves them on the version the form was opened on, the fields first, then the text; one Undo takes both back. A text the engine sent cut is not offered, and with an older engine the text and the notes are changed in the file. *Import contacts ...* (the button beside the tabs) reads a vCard (.vcf, 3.0 or 4.0) or CSV file (.csv, UTF-8, at most 240 kB) into an area: picking the file (and the area, and for a CSV the delimiter, found by itself or chosen) starts a trial run that writes nothing and shows what would be made (with the ids), the duplicates (a mail address a contact already holds, named by that contact's id: never imported, never overwritten), the refused records and what is not taken over; *Import n* makes them, and the dialog shows the result. *Export contacts ...* saves the valid contacts (all, or of an area, a tag, an organisation) as a vCard (4.0 or 3.0) or a CSV (semicolon, comma or tab; the byte order mark for Excel; a cell that starts like a spreadsheet formula, such as a phone `+49 ...`, gets an apostrophe in front unless *Cells as they are* is ticked) through the browser's download. Neither the report nor any status names an address or a number. It works in the web variant too (the same views over the folder you chose), and the page is laid out for a phone; a paired phone gets them cut (see "Contacts through the hub"). Not stored in any message: the page never puts an address or a number into a status, a toast or a conflict note.
- **Lists.** The tab *Lists* (`#view=lists`, only when the engine keeps checklists) holds quick lists of short
  entries without the weight of a task, several of them for different purposes (support cases, things learned, a scratch
  list): chosen in the side bar (with how many entries of each are open), made with *New list* (also in the tab), renamed, and deleted once empty. Each list is
  a folder `_list-<name>/` of the vault, each entry a Markdown file in it, so Neovim and git see them as they are. Type a
  line and press Enter: the entry comes at the top (the newest first); a `#word` of the line becomes a tag (`Ticket #sap
  anlegen`). With an engine that keeps an order of its own (capability `entry_order`, tasks.nvim `2680992` on) each
  entry has a grip at its start: drag it to another place; or click it for the buttons *Up* and *Down*; or choose it
  and press the arrow keys up and down (the grip keeps the focus and the new place is said). The engine writes the place
  into the files (`rank:`), so the order holds in every view and on every device; a new entry still comes at the top,
  and Undo puts a moved entry back. A step goes to the entry above or below as shown: under a filter it passes the
  entries the filter hides, and the last entry of a page moves down only once *Show more* read the next page. A vault without a list gets its first one ("Quick list") with the first entry. A picture pasted into the line
  (Ctrl+V) becomes an entry with that picture. Tick an entry as done or open it again. A ticked entry goes into the part
  *Done (n)* below the list, folded until you open it (its entries are read on their own, with their own *Show more*);
  it opens by itself when the entry you are working in, or one you have chosen, goes there, so nothing you typed or
  chose drops out of sight (when its place there is behind the first page, up to four more pages are read to find it; past that, *Show more* of the part reads on). An entry
  ticked or opened again while the list is read is shown once, in the list. Under *Show: All* the open and the done
  entries are two questions to the engine, asked at once: an entry ticked after the engine answered the one of the done
  entries and before it answered the one of the open entries is in neither part (and the count is one short) until the
  list is read again, which the event of the hub for the changed file does at once (decided 2026-12-14: no change of
  the contract for it). The filter *Show: Open* or *Done* shows only those, in the list itself. Open an entry to
  change its title, tags
  and text (Markdown: lists, tables, code, with the pictures of its folder drawn; a row of buttons above the text, and
  Ctrl+B, Ctrl+I, Ctrl+K in it, put the marks of bold, italic, a heading, the lists, a checklist, code, a block of code,
  a link or a quote around what is selected, and Ctrl+Z takes such a step back; title, tags and text are saved by
  themselves a moment after you stop typing, when the focus leaves the form and when the entry is closed, with
  *Saving …* and *Saved* beside *Close* (no toast for each pause), and *Undo* beside *Saved* takes the last pause back;
  an empty title is not saved, the rest is; changed elsewhere meanwhile, what you typed stays and you choose to save it
  over the other version or take that one, and what could not be saved comes back when the entry is opened again after
  it left the page), to attach a file, a picture (also
  pasted), a video, a board of the drawing surface or a recording (a file, or recorded with the microphone), to make it
  a task of an area (the task gets its title, text, tags and attachments; the entry is gone; the choice also names the
  areas of the other vaults of the hub, and in the web variant those of the other folders used before, one group each;
  there the task is made in that vault and the entry stays here, done, with the id of the task as `<vault>:<area>/<slug>`;
  a folder of the web variant that lost its permission after a restart offers *Allow access to ...*, which asks the
  browser in that click; Firefox and Safari, which only read, offer no other folder) or to delete it (an entry
  without attachments comes back with Undo; one with attachments asks first). *Delete the done ones* clears every
  ticked entry of the list in one step (asked first when one of them has attachments). The filter above the entries (words of the
  title, text or tags; a tag with its count; a span of days; open, done or all) is the engine's; *Export* gives what the
  filter shows as a Markdown file (an entry per block, the blocks apart by `---`), a CSV file, the printer or a PDF, and,
  in the web variant, a PNG picture. It works the same in the web variant.
  With an engine that nests entries (`entry_nest`) an entry can have entries below it, drawn in by their depth: with the
  grip chosen, the arrow right nests it under the entry above at its level and the arrow left takes it a level out (also
  the buttons *Indent* and *Outdent*); a step or a drop moves among its siblings only, and its entries go along. An entry
  with entries below says how many of them are open; opened, it offers each point of its text as an entry below it, and
  a nested entry can go back into the text above. Made a task, it asks whether the entries below go into the task as
  points or stay in the list one level up; a task of another vault takes no entry with entries below (and when a later
  step of that move fails, the hub takes the new task back). *Select* shows a box at each entry (Shift+click chooses a
  run) to delete, tick, open again, pin, unpin or move into another list in one step; where the engine keeps favorites,
  a star at an entry pins it on top of the list. *Export* also copies: the Markdown as it is, as rich text or with the
  links written out, and CSV.
- **Calendar.** *Office › Time*, tab *Calendar* (`#view=calendar`) shows the open tasks on their days, a month or a week (Monday first, today marked). A task stands on its `due` day; with a `start` before it, it also stands on the days from start to due (dashed on the start day, dotted in between). A task past its due date is marked as in the list. Tasks without a date are in a list on the right. Dragging a task onto a day sets its `due` date, dragging it to that list takes the date away; both are written through the engine (which refuses a `due` before the `start`, in its own words) and can be undone. A click on a task opens it, and the detail sets `due` and `start` without dragging. The keys do it too: one day of the grid takes Tab, the arrow keys (or `h` `j` `k` `l`) go over the days and into the next month, Home and End go to the ends of the week, PageUp and PageDown a month on; `m` on a task picks it up, Enter puts it on the day under the focus and Escape gives up; Shift with an arrow moves the due date of the task under the focus, Delete takes it away. On a touch screen a task is dragged by its grip, as a card of the board is. Your private study time is a layer of its own, off at first (*Study time*; see *Private study time in the calendar*).
- **Inner tabs.** Views that show the same thing from another side are one page with one entry in the menu: *Statistics* (Overview, Areas, History, Figures), *Time* (Calendar, Task calendar, Timeline), *Knowledge* (Evidence, Notes & sources) and *Badges*, with the rewards below them. A strip over the page leads from one inner tab to the next; each is a link with an address of its own, opened in a new tab with a middle click, and the palette names each of them. The addresses and keys from before (`#view=statsareas`, `#view=timeline`, `#view=rewards`, `g k`, ...) open the page on that tab or at that section. A tab the engine does not serve is left out.
- **Task calendar.** *Office › Time*, tab *Task calendar* (`#view=taskcalendar`, keys `g k`) shows every task, open and finished, on the day of a date you choose: *made* (`created`), *finished* (the day in the name of its Backlog file), *due*, *start*, *changed* (`updated`) or *reminder* (`remind`). It is a view for looking back and over, not for planning: nothing is dragged here (the calendar moves due dates). The period is a day, a week, a month, a year or a range of your own (*From – to*, at most 400 days); Back and Forward move it by its length, Today returns. A week or a month is a tile per day with its tasks (an open one ○, a finished one ✓, the kind as the colour of its edge and in words for a screen reader), more than five as "+n more"; the year shows the number of tasks of each day as a density (four shades and the number); a day and a range of your own are a list by day. A click on a day (or Enter on it; the arrow keys go over the days, Home and End to the ends of the week) lists all its tasks beside the grid, where Tab reaches them; a click on a task opens it, a finished one read only. The filter of the list holds: the open tasks are the list's, the finished ones are narrowed by the parts a finished task carries (kind, priority, effort, value, tags, plan, phase, area, text, and with an engine that sends their dates also who it is for, category, severity, the dates and the reminder), and the bar names the parts it could not take. The finished tasks come from the engine (`tasks.finished`, a page of 100 at a time, at most 3,000; more and the bar says so). By *finished* it is asked for the days of the period, by *made* for the tasks made in it (`window: created`), by *due*, *start*, *changed* or *reminder* for the tasks whose date lies in it (`window: due` and so on); each step to another period asks again, mostly one page. An engine without that window for the other dates is asked once for the newest finished tasks (a step to the next period reads nothing again), and the bar says when older ones are missing. An older engine carries only *made* and *finished* for finished tasks; then by the other dates only the open tasks are shown, and the bar says that too. *Finished tasks too* switches them off. Date field, period and that switch are kept on this device.
- **Worktime.** *Office › Worktime* (`#view=worktime`, there when the engine reads and sums the calendar entries that are no meetings: `time_entries`, `time_stats`) shows the hours of work per day as the engine sums them (`tasks.time_stats`): a week or a month is a tile per day with its hours of `work`, the year a heatmap of its days (four shades: the share of the most work of a day in the year; a hatched day ◌ has an absence, its reason in the name of the day). In the week each day says two figures, the whole time entered and the paid one (*paid*), and a bracket under the row adds both up for the week: paid are the types that count as work time (the short break among them) and the paid absences (PTO, vacation, paid absence); the lunch break and *unpaid* are taken off where they lie within paid time (a day entered around lunch has nothing to take off). These two come from the spans of the entries, what lies over each other counted once; a day-long entry has no span and adds nothing. The bar names the work of the period and the days of absence; *As a table* (below the plan of a day) holds the same figures as text (the days of a week or a month, the months of a year, the other types beside the work). Back, Today and Forward move the period; the period is kept on this device. The arrow keys go over the days (Home and End to the ends of the week), Enter or a click opens the plan of the day below: the hour grid of that one day with its entries and its sums by type, with 08:00 on top (also for today late at night; the night is a scroll up). Its head steps on without closing it: ‹ and › go to the day before and after, *Today* to today, and ‹‹ and ›› (or Shift and a click on ‹ or ›) jump by the span chosen above, to the same weekday a week away or the same day a month or a year away (in a shorter month its last day); past the period shown, the view above goes with it. *Plan* (Day, Week, Month) in its head switches it to the hour grid of the seven days of its week, with every entry in its column, or to the days of its month, a cell per day with its entries listed (whole days first, then by their beginning; past three a *+n*); ‹ and › then go by weeks or months, and the choice stays while stepping. In the month a click on a day (or Enter on it; the arrow keys go over the days) or on *+n* opens its day plan, a click on an entry its form; a day chosen above always opens its day plan. In the day and the week a click on empty time opens the form of a new entry of the quarter hour it falls in (a click at 11:05 is 11:00-11:15), a drag one over the quarter hours it covers; the form writes it, and changes or removes an entry clicked, with Undo as in the calendar. *New entry* opens the form without a pointer. A new entry goes to the area used last, else to an area *Zeit* or *Time*. Without `time_ops` (or read only) nothing is made. Apart from the two figures of the week, the page adds nothing up: every hour is the engine's.
- **The statistics of Worktime.** *Statistics* below the plan opens the figures of the period shown above, or of days of
  your own choice (at most 400): the hours stacked by type per day, week or month, the hours per case or tag (most first),
  per weekday, over the day in quarter hours, and per week as a trend. Every chart has *As table* with the same figures, a
  day of absence stands there with its reason. A click on a tag opens the plan with its entries alone, *Show all entries*
  brings the others back. An entry with two tags counts in both. How much you should have worked is not in it yet: the
  engine keeps no target hours.
- **Working order.** *Plan › Working order* (`#view=workorder`; an engine with the capability `work_order`) shows the open tasks of one area in the order to work through them, as the engine reckons it (`GET /api/tasks/work_order?area=&variant=&first_plan=&actor=`, the engine's `tasks.work_order`): no task before one it waits for, then priority, then the place set by hand or, without one, due date and value per effort. Every row says what decided its place, in the engine's words; below the list stands what cannot be started now, each with its reason (parked, waits for a decision, waits for a task outside the area, its start day has not come, a circle). *Order* switches to the quick variant (value per effort first), *Plan first* puts the tasks of a plan and what they wait for ahead, *For whom* keeps the rows of one actor, and *Open the next task* opens the first row. A row is moved by its grip (mouse, pen or finger), with `Alt`+`Up` and `Alt`+`Down` on the grip, or with the two arrow buttons of the row (an engine with `reorder_area`); rows are moved in the standard order without a plan put first, where a place means what the screen shows. The page reckons no rule itself: it asks the engine in a dry run, shows its reason when it does not take the place, and reads the list again after the write, so a row that stands where it stood (a dependency or a priority weighs more) is said so. A move writes the moved task, of its neighbours only what has to make room, and never a task of another area; one that would number more than five files names their number first and waits for a click. *Undo* on the message takes back every file the move wrote; if one of them changed meanwhile, the others are taken back and that one is named. The phone page shows the same list of each released area with its reasons and what cannot be started, read only.
- **Timeline.** *Office › Time*, tab *Timeline* (`#view=timeline`) shows the open tasks as bars over the days (Gantt-like): a bar from `start` to `due`, a mark for a task that has only one of the two; a line marks today, and the zoom (under *View options*, as is the grouping) fits about a week, a month or a quarter into the width. The rows are grouped by plan (with projects: a project above its plans, its bar spanning them) or by area, and a group folds to its head. An arrow goes from a task to the one that waits for it (`blocked_by` solid, `after` dashed); a thick arrow in the warning colour points back in time: the task ends after its follower begins. Dragging a bar moves both dates, dragging one of its ends moves that date only; a finger drags by the grip of the row or by an end. With the keys: the arrows (or `h` `j` `k` `l`) go over the tasks and the parts of a bar (name, start, bar, end); hold Shift and press left or right to move the part under the focus by a day (PageUp and PageDown: a week), and let go of Shift to save it as one change (Escape gives up). Each change is one write through the engine (which refuses a `start` after the `due`, in its own words) and can be undone. The table under the picture (*As a list*) names what each task waits for and sets `start` and `due` in date fields (written when a field is left, or on Enter), also for the tasks without a date. The timeline follows the filter of the list and reaches a year back and two years on; a bar beyond is cut at the edge. *Show* switches between *planned* (all of the above) and *actual*: how long tasks took. Each bar then runs from the day a task was made (`created`) to the day it was finished (the day in the name of its Backlog file), or to today while it is open, with its days at its end; *Begins* switches the start of the bars to the day the task was begun (`started`: the first change to `doing`, written by the engine), and the tasks never begun are then counted, not drawn. Above a bar, thin, the plan from `start` to `due` where the task has one (a finished one too), so that a delay shows; an open bar past its due date, and a finished one finished after it, is in the warning colour. *Tasks* chooses the finished ones (of the last year, read from the engine page by page), the open ones or both; the filter of the list holds as in the task calendar (for the finished ones only the parts they carry; the bar names the rest). Nothing is dragged in *actual*; the arrow keys go over the rows, Enter opens a task (a finished one read only), and the table under the picture lists made, finished, days and plan. With an engine that does not know the day begun, *Begins* is not there and the bars start on the day the task was made. In the planned mode a bar held at the left or right edge of the picture scrolls it on (faster the nearer the edge), and the days that come into view count into the move; the zoom and the grouping are remembered per device. A late bar (and a late chip of the planning calendar) carries a flag and the word *overdue* in its name, not only the warning colour; a press or Shift with an arrow while a write is on its way says *Still saving* instead of being dropped.
- **Time travel.** In the timeline's mode *actual* a player plays the history of the filter of the list, from the first day of a period (*Period*: 30, 120 or 365 days) to today. It shows four figures for the window behind the play head (*Window*: a day, a week or a month): the tasks open on that day, those made and those finished in the window, and the balance (finished minus new); above the lanes an area shows how many were open over the days, and each task of the picture is a thin lane from the day it was made (or begun, as *Begins* says) to the day it was finished: green while it is new in the window, faint once it is finished. *Play* lets the time run (*Smooth*, the default: three days a second at 1x) or jump a window a beat (*Steps*: a step a second at 1x, each step glides there); *Speed* goes from 0.5x to 8x, *Repeat* starts again at the end. The back and forward buttons go a window, *Today* to today, the scrubber to any day. Keys inside the player: Space plays or holds (on a button Space is that button's), the left and right arrow go a window back or forward, Home to the first day, End to today. Nothing starts on its own; when the filter of the list changes, the player holds. With *reduce motion* on in the system there is no smooth mode and no glide, and Play takes a single step. The stand is said to a screen reader only while the player holds. A filter can have **an animation of its own**: a table (`EFFECTS` in `ui/src/lib/timeTravelEffects.ts`) names it per sort of filter (project, plan, area, tag), and a filter without an entry plays as described. The first one is the *milestone of a project*: with one project chosen in the filter, the days a plan of it, a stage of a plan or the project itself was finished stand as diamonds in the picture, and Play stays there for a moment, enlarges the diamond, names what was reached (a screen reader is told too) and runs on; how long and how much are numbers in that table. While the player holds, the milestones of the window are named; with *reduce motion* the diamond is large at once. The days come from the engine (`events` of `tasks.history`, capability `history_events`) and are asked again when something was finished or opened again. The history is read from the engine once per filter and period (`tasks.activity`: made and finished per day; the open tasks per area) and played from memory; when a task was made or finished meanwhile it is read again in the background, and the player goes on; the player is there only when the engine serves it. Of the filter, the history follows the areas (up to eight one by one, more: the whole vault, and the player says so); the lanes follow the whole filter.
- **A view in a new tab.** A middle click on an area or a tab (or `Ctrl`+click, or `Ctrl`+`Enter` on it; `Cmd` on a Mac) opens the same page in a new tab or window at that view (`#view=<name>`), the way a link opens; the tab it came from keeps its view, and the new one does not change the view the page opens on next time. The hub's new tab has the session of the old one; the web variant's new window asks for the folder (or for access to the one used last).
- **Back and Forward keep the filter, the plan, the order and the statistics.** Each place of the browser history (a view, and the task open in it) keeps the filter of the list it had when you left it: Back and Forward set that filter again. Changing the filter is no step of its own (typing in the search box writes nothing until you pause), it changes the place you are at. The filter is in the address too (`#view=list&filter=...`, while it is short enough), so a reload, a copied link and a new tab show it; an address without one keeps the filter the page remembers. The same holds for the plan chosen in the plan view, the order of the list and the field and order of the statistics: each place keeps them, Back and Forward set them again, a change is no step of its own. The plan and the order are in the address as well (`&plan=...`, `&sort=...`, left out for every task and the plan's order), the field of the statistics only in the entry of the place. An older entry, or a value this page does not know, leaves the state as it is.
- **The tile Today.** On the Today page a tile counts what happened in a period (a day, a week, a month or days you name, paged back and forth; the period before the one shown is read ahead, so its figures are there at once): the tasks finished, made and changed and the *open balance* (how the number of open tasks changed); these four are shown until you choose, and your own choice is kept as you made it. While the period shown does not hold today, a button before the arrows goes *Back to today*: to the day, week or month of today, which the tile then follows again, over midnight too; from days you named it goes to the day of today, and your days are kept for the next time you choose *Period*. As you choose it also counts the quick wins, the effort, the commits, the bugs and the tasks of priority 1 among the finished. The made and the changed ones are counted from the open tasks, the finished ones are the engine's (the Backlogs). *Made* takes in the finished tasks made in the period too, also those finished only after it, and the open balance is made minus finished; an engine that cannot count by the day made gives only those made and finished in the period (the hint says so). The filter of the list holds here too, and the tile says *Filtered*: the open tasks are those the list shows, and the finished ones are narrowed by the parts of the filter a finished task carries (the areas, the search words, kind, priority, effort, value, tags, plan and phase). One area is asked of the engine; the rest is applied to the finished tasks read (at most 500, more makes every figure "at least"). What a finished task does not carry (its status, who, its dates, its project, the readiness, a reminder, connections, a quick win of the open ones) is not taken for them, and the tile names it. The tile prints or saves as an image, with *Filtered* beside the days. Every number is a button: it opens a float with the tasks it counts (new: made in the period; changed: changed in it and made earlier; finished, and the part of them a derived number counts), and the title with the days opens all three groups together. A task opens its detail as in the list. *Open in the list* takes the new ones to the list (the filter stays, the made date is the period) and the finished ones to the view Done with the period, where that view shows exactly them (nothing but an area narrows). When more were finished than were read, the float says it shows part of them.
- **The tile Follow-up.** The Today page (`g h`) names the meetings of the last 60 days that are over and still planned, or done without a result, the latest first (at most 20). A title opens the meeting's page, *Mark as done* closes a planned one (with *Undo*), *No result is fine* puts one away in this browser only, nothing is written. An occurrence of a series carries the sign of the series (a dotted frame while it has no file), and of a series only its last past occurrence is named. The tile is moved and hidden like the others.
- **Statistics.** *Review › Statistics* is one page with four inner tabs, each with its own link: *Overview* (`#view=stats`, `g s`) has every card, *Areas* (`#view=statsareas`) the bars and their table, *History* (`#view=statshistory`) the history of a figure and the period with its sessions, *Figures* (`#view=statsfigures`) the headline numbers with *Effort and value* and *Age of the open tasks*; the palette offers each of them ("Statistics: Areas"). They share the filter, the field the bars are cut up by and the layout, and a number of another view (Today) opens its history in *History*. The overview shows the vault at a glance, one card under the other below the filter: first *Open tasks per area*, a bar per area cut up by one field (status, effort, kind, priority, readiness, who, value, severity, category, scope, tag, plan, phase or project), with the choice of the field and the order of the areas (most tasks first or by name) in the side bar (*Cut up by*) and remembered, and the card says the field; then *The vault in numbers*: the open tasks, the ready, doing and blocked ones, the engine's quick wins and the tasks without an effort as numbers, with the tiles of the fields; then *Effort and value*, a table of the open tasks with the values as rows and the efforts as columns (the sizes and values of the vault, days as one column), each number on a tint that grows with it, so that at the top left stands what brings much and costs little, and under it how many tasks have no effort or no value; then *Age of the open tasks*, six bars from *up to 1 week* to *over 3 months* by the day a task was made (its `created`; the day of the page is today); a number and a bar open exactly their tasks in the list; then the *History* of a figure (below); then *The numbers per area*, the same numbers as a table with a row for all areas; and last *Sums per area* (also in *Areas*; an engine with `list_query`): per area how many open tasks match and their effort in days, "from n" of them that have one, as the engine sums them up (`list` with `group_by=area`, through `GET /api/tasks/list_groups`). The engine is asked with the areas and groups, the statuses, the effort (sizes, or at least / at most) and the missing fields of the filter; when the filter holds more than that (tags, a search, ...), the card says that the rest of the filter is not part of these sums. Each card folds by its head (a click, or `Enter`/`Space` on it; remembered per card and device, part of *Layout of the views*). Two buttons in the head of a card come with the pointer over it or the focus in it (always on a touch screen): one opens the card alone in a new window (`#view=stats&card=<name>`, with the same filter, field and order; *Show all statistics* there brings back the rest; not offered where the page cannot open a window), the other is a menu to print the card alone (the light theme on paper, the other cards left off) or to export it: its numbers as CSV or Markdown (a file or the clipboard), the bars, the table of effort and value, the ages and the history as an SVG drawing in the colours shown. When a card names private or unclassified areas, the page asks first, as the button *Export* does; when only the released ones go, the others are one line together (*areas not released*), so that the lines still add up. A task with several categories, scopes or tags counts in each of them, and the view says so (the stacks can then add up to more than the tasks; the total stays the number of tasks). A field the tasks name freely (category, scope, tag, plan, phase, project) shows its ten most frequent values, the rest as *further*. A click on *further* (a bar, a cell, the legend) sets one choice, "a value beyond the ten named", not every other value one by one: the list shows one chip *Tag: further (n)* (n: how many values it stands for), the address, the history and a saved filter keep one short entry, and with one tag chosen, or with *all of them* on, it holds together with that choice (the list then shows exactly what the stack counted). A due date is not a field to cut by: the filter can only say *overdue*. In *The vault in numbers* stands one tile per field with how the tasks spread over its values (a small bar and the numbers; a value opens its tasks in the list); at first the tiles of status, effort, kind, priority, readiness and who are shown. Every tile, a number too, has an x in its corner (on hover and focus, always on a touch screen) that takes it out of the view; the choice *Tiles* at the top of the card, there while a tile is hidden, lists them all, brings tiles back and hides them, and its reset shows them as they came. The choice is remembered per device and is part of *Options > Defaults ... > Layout of the views*. Only the tasks the filter keeps are counted. Every number, every part of a bar and every cell opens its tasks in the list, with the filter that was on narrowed to that area and value. What was finished in the last 30 days stands beside them as a number (a click opens *Finished* with that period) and as a column per area; the engine counts it, and of the filter only the areas apply. An entry of the legend narrows without leaving the view: the statistics then count only that value, more entries add theirs, a second click takes it away. It is the filter of the list, so the bar on top names it and *Clear all filters* takes it away too. That bar is the filter bar of the list itself (the search, areas, status, who, and *More filters* with every further field): what is chosen there narrows the list as well, and the other way round. What only the list needs is left out (the order, the areas set apart, the finished tasks below the list, the export); the saved filters are there (*Load filter*, *Save filter ...*). The button *Filter* folds the bar to one line that says how many tasks are counted, with the strip of the other views naming what is on; folded or not is remembered per device. The plan, the calendar, the task calendar and the timeline carry the same bar (folded at first, remembered for each of those views; the plan's bar narrows the stages only, as its strip says). An effort written in days (`3d`) is counted as *in days*: the page names no size for it, that is the engine's rule. Under the numbers stand the *Milestones* of the areas the filter keeps (`<area>/ROADMAP/milestones/`, an engine with milestones): each with its state as a word and a mark of its own (reached, overdue, open, planned, parked), its day and how much of it is done as the engine counts it, what is overdue first and what is reached last. A milestone opens a dialog with its members, what each counts, a member that is in it twice or names nothing, and the lines of its history; a plan, project, learning path, meeting or open task there leads to its own page. The timeline has them in a row of their own above the tasks and the calendar in the cell of the day, each on its target day and on the day it was reached, in the same shapes; a mark opens the milestone. Marks that would lie on each other in the timeline stand as one with their number and open a list. *New milestone* in the statistics and *Edit* in the dialog open the form (capabilities `milestone_new`, `milestone_set`): title, day, state, whether it is reached by itself or by hand, and its members, chosen from the open tasks, plans, projects, learning paths and meetings; what the engine refuses is said in the form, and what was typed stays. A phone cannot do this. A milestone that is reached is congratulated on once, in one of the open windows of the browser, with a card that stays until it is closed; *Options*, *Appearance* switches it off.
- **History of a figure.** Under the bars of the statistics stands *History*: one figure of the vault as a line over time (open, ready, doing, blocked, waiting for a blocker, parked, with a value, with an effort, the sums of the values and of the effort in days, and what was finished and created per day), over the last 7, 30 or 90 days, the last 12 months or days of your own (*Period* in the side bar); more than 120 days are drawn by week. The numbers are the engine's: tasks.nvim writes the figures down per day and area whenever they change, in the folder `_Telemetry/history` of the vault (plain text, so a second machine has it after `git pull`), and the page only draws them. A filled point is a day on which a row was written, a hollow one a day the figure was carried over, and a day before the history began has no point. The pointer anywhere over the drawing (the whole height, the nearest day counts) shows that day at once: the date, the figure, a word when it was carried over, and with bands the count of every value shown, each with its colour; the day's point stands out, also where more than 62 days draw no points, and by week the readout names the week. The arrow keys on the drawing walk the days (Page Up and Down a week, Home and End the ends, Escape puts the readout away), and a finger shows it with the first tap. A click on a day, Enter, or the button of the readout shows the tasks of that day (by week: of that week): for *Created per day* the tasks made on it and for a level the tasks changed on it (a task carries the day of its last change only, so an older day lists the tasks not touched since), both in the list with the day in the filter bar, where it is taken off again; for *Finished per day* the view *Done* of that day. The series holds numbers, no ids, so the tasks that were open on a past day cannot be listed. Back leads to the chart again. The values behind the line are a table for a screen reader (not shown), and the export of the card. The history follows *Cut up by*: by status, readiness, kind, priority, who, effort size, value or severity, which the series counts per day, it draws the open tasks as bands stacked per value, in the colours of the bars, and a value is taken out and back by its entry in the legend above them (another figure stays one line; the note offers the open tasks); a day without the counts (an older row) is a gap in the bands with a word why, never zeros, and a history with none keeps the one line and says so; so does a field the series does not count per value (a tag, a plan). The filter narrows the line to its areas (up to eight are added up, more than that shows the whole vault and says so); the figure and the period are remembered per device and are part of *Layout of the views*. A vault without a history says so and offers *Start the history today*. Each number of the overview that has a history (ready, doing, blocked, with value) carries a small line symbol in its corner: a click on it, or the key `h` on the number, opens *Review > History* with that figure chosen, and *Back to the overview* there returns to where you were, scrolled as before. The click on the number itself still opens its tasks.
- **Period and sessions.** Under the history stands *Period and sessions* (capability `activity`; in *Overview* and *History*): the figures of a period, chosen as in the tile *Today* (*Day | Week | Month | Period*, the arrows turn the page, *Back to today*), each beside the difference to the period before (a period that holds today is not over: it is compared with as many days of the period before as have begun, a day that is still running with nothing, and the section says so): tasks created and finished, the balance with its direction in words (*the backlog shrinks / grows*), "3 finished per 2 new" in whole numbers, the effort of the finished tasks (those without an effort are counted beside it, never estimated), the lead time (median and 90th percentile) and the commits of the vault, each counted on its own day (capability `activity_commits`; left out without a git history, as in the web variant, which shows a sentence instead of the sessions). *created* opens the list with those days as the filter of the day made, *finished* the view *Done* with the period. Below, the working sessions of the period from the git history of the vault, newest first (capability `activity_sessions`): day, time, duration, commits, new and finished tasks, balance; *Pause* (30 to 240 minutes, default 60) says from which gap between two commits a new session begins, and a number of a session opens the tasks of its day. The day of a session unfolds the tasks it finished and created (capability `activity_session_ids`): an open one opens over the view, a finished one to read only. When commits fall into the period but the session they belong to began earlier, the section says that instead of "no commits". On a narrow page every session is a card. A bar per day (per week for a period of more than 62 days) repeats it for the eye, finished upward and created downward; the pointer or the arrow keys show the figures of a day, as in the history. The engine counts every figure; the page only lays them out. A vault that is no git repository (and the single-file page, whose folder has no history) says so in place of the sessions; an engine without `activity` shows no section. The three questions behind a choice (the period, what it is compared with, the sessions) are answered each on its own: one that fails is named with *Try again* and the rest stands, and when a new state of the vault cannot be read the figures read before stay under the message. Of the filter only one area or area group narrows the figures; with several areas the whole vault is counted and the section says so. The period and the pause are remembered in this browser. The tile *Today* links here with its own period (*See this period in the statistics*).
- **Decisions.** The view *Decisions* (menu *Check*; only with an engine that keeps them, capability `decisions`) shows what AI sessions decided by themselves, one at a time, the important ones first: what the session chose, the other options with what each means, why, and the task and commits it refers to. *Fits* (`p`) confirms it, *Something else* (`a`, then `1` to `6`) records another option or your own words and may leave a follow-up task, *Later* (`s`) writes nothing. Closing the page or leaving the view never answers. The period and the area are chosen in the side bar, and what narrows them is said in the view; an open one the period leaves out is counted. Nothing there grants a permission, a deletion or a release, and the page of the phone does not have the view yet (the hub already gives a paired phone the decisions of released areas and takes a picked answer).
- **Machines.** *Review > Machines* (`#view=machines`; capability `machines`) is one card per machine that a finished task or a valid claim names, the machine of the hub first: the tasks claimed on it now (who, since when) or *No task claimed* (a machine without a claim may still be busy or switched off; that is not known), what was finished today, in 7 and in 30 days, and the last finished task. *Details* shows its days, areas and finished tasks; *Show test runs in testing-desktop* opens testing-desktop at the machine, with what testing.nvim ran there (on the PC, with a testing-desktop that knows `open --machine`). Tasks that name no machine are on a card of their own, so the cards add up to the number of *Today*; a task worked on two machines counts on both, and the page says so. The choice *Finished on* (all, each machine, unknown) narrows the finished tasks to one machine and is remembered in this browser. It is a tile that comes folded, its head naming what is chosen (with a button back to all while it is narrowed), and it is remembered whether it was left unfolded. It stands only where something follows it: under the overview of *Today* (in the tile of the day when the overview is hidden; with that tile hidden it stays while the overview counts finished tasks with an open or red CI), in *Done*, above the finished tasks below the list, in the task calendar while it shows finished tasks, in the timeline of what happened, and inside those cards of the statistics that follow (the figures while the tile of the finished tasks is shown, *Period and sessions*, the table of the areas for its finished column). The open tasks, the made and changed ones, the balance, the bars and the history are not narrowed, and a page with nothing that follows says that the choice does not apply there. The names of the machines come from the engine (`worked_on`, `finished_on`, the claims); a paired phone gets none of them.
- **Acceptance.** The view *Acceptance* (`g a`) is the one list of the open live checks, in three groups, each with its count: *Waiting for your judgement* (a test sheet green by machine, `inbox`), *By hand, with a test sheet* (`manual`) - the engine reads the states line of the block `testing sheets report --tasks` writes into the task - and *By hand, without a test sheet*: the open live checks without the block (tag `needs-live-test`, status open, doing or decision; real accounts, another machine, use over days) with the boxes of their `## Akzeptanz` section. The same groups as the engine's lists `abnahme-inbox`, `abnahme-manual` and `abnahme-by-hand` (`tasks list @abnahme-by-hand`). A task with a red (stale, never run) sheet and a waiting one is shown with its waiting points and a note on the red sheet, and *Finish the task ...* is not offered while a sheet is red; the engine's lists sort it by its worst sheet (`--sheet=red`). The filter of the app (areas and the rest) narrows the view like every other. Keys: `j` / `k` move over the tasks and their points, Space ticks the point under the cursor (refused with "Still saving" while a write is on its way, as in the inbox). Whether a sheet is a test sheet or a feature sheet (field `feature` of testing.nvim) is not shown yet: the block does not carry it. Each sheet task shows the snapshots of its sheets as text grids and its points (to judge, by hand) as checkboxes; a tick is written into the task as the one changed line of its text (`set_body` on the version read, so a change made elsewhere is never written over: the page reads the task again and asks for the tick once more). When every point is ticked the page offers *Finish the task ...* (the usual dialog); nothing is finished by itself. The snapshots are read by the hub from the plugin checkouts (`REPOS_DIR`), see `docs/SECURITY.md`; the page runs without them (the web variant, a hub without `REPOS_DIR`) and says that a snapshot cannot be shown. In the page without a hub the snapshots come from the folder of the plugin checkouts, which you choose once; it is only read. With a hub, *Run the test sheet* runs the sheets of a task now (one run at a time); its state then arrives in the task's block.
- **Test sheets in the detail.** The detail of a task with the block of `testing sheets report --tasks` lists its sheets under *Test sheets*: name, id and the state the last report wrote (red, stale, never ran, green and waiting for your judgement, by hand, green). Nothing is run from there; the page without a hub says that a run goes through tasks mobile or the hub on the PC.
- **Copy a text.** The text of a task (in the detail), a document of the area *Documents*, a Markdown or text file of a document, a rule and the text of a learning path have *Copy text* with a choice beside it: *Rich text* (HTML with the Markdown as text beside it, so a paste into a ticket, a mail or a chat keeps links, lists and tables), *Links written out* (the Markdown with every link `[text](address)` as `text (address)`, the address alone when the text is empty or the address itself, images alike, `<address>` without its brackets, fenced code blocks as they are: for fields that take plain text only) and *Normal* (as it is). The choice is one for every copy of a text and stays in the browser; *Options > Defaults ... > Reset everything ...* makes it *Rich text* again. A browser that puts no rich text on the clipboard gets the Markdown, and the message says so. The same three formats as `:Markdown copy html|plain|raw` of markdown.nvim; the conversion is the kit's (`appkit-ui/copy`). A path, an id or a command line is copied as it is.
- **Pinned tabs.** A task, a plan or a document can stand as a tab of its own beside the views of the area: *Pin as a tab* at the head of an open task and in its context menu, and the pin beside the tabs for the plan or the document that is shown. A pinned task fills the page; a pinned plan is the plan view on that plan and a pinned document the reader on it, while the tab of the view shows the view without them. The tab carries the name of its thing and follows it when that changes. `Delete` on the tab or its ✕ closes it, a drag or `Ctrl+Shift+Left` and `Right` moves it, and *All tabs* does both with single presses; a tab whose thing is gone says so. The tabs belong to the area they were pinned in and to the vault, and stay after a restart (`localStorage`, `tasks-desktop.tabs@<vault>`). Those of an area that is private or has no class are not written there: they stay until the page closes, and the page says so when you pin one.
- **View options.** The button *View options* at the end of the tabs holds how the view shown groups, orders and draws: the order, *By area* and the size of the list, the fold of all columns of the board, the field, the form and the rows of a saved view, the plan as stages, as a graph or as a comparison, the zoom and the grouping of the timeline. A view without such a choice has no button.
- **Export.** The button *Export* at the end of the tabs, while the list, the board, the plan, a saved view or a view with tables of figures is shown (and the palette, `Export: ...`), saves what that view shows as a CSV, JSON or Markdown file, or copies it to the clipboard (Markdown also as rich text or with the links written out, as *Copy a text* below): the tasks after filter and search (in the list only the marked ones when some are marked; the other views do not show the marks), in the view's order and with the group each stands in, in the words the view uses (the board's column, the plan's stage, the group of a saved view, and for a matrix the column as the group and the row beside it; a task the view shows in two groups is two rows). The entries are there only in a view that shows tasks (not on Today, in the inbox or with no saved view open), and a saved view that shows only a note exports nothing. The file is named by the view and the day (`tasks-board-2026-10-24.csv`); a JSON file says its format (`tasks-desktop-export/1`) and the view. When the export would hold tasks of private or unclassified areas, the page asks first: it names these areas and offers to export everything, only the released areas, or nothing. The question comes with every export (nothing leaves without a word), and it is not kept; without `areas.json` in the folder (the page without the hub) every area is unclassified, and the question says so. When only the released areas go, the message says how many tasks stayed in the app; the name of a plan or a saved view kept in such an area is in neither the file's name nor its text (a task keeps its place without the id of such a plan or project; a saved view grouped by project names such a group without its id). Until the classes are read after a start nothing leaves, and the message says that. An export of nothing is not made and says so. A CSV cell that a spreadsheet would run as a formula gets a quote mark in front; the file starts with a byte order mark and has CR LF rows, and the columns are split at `;` where the system's locale writes a decimal comma (a German spreadsheet expects that) and at `,` otherwise. The page may write the clipboard on a click and never read it (`clipboard-write=(self)`, see `docs/SECURITY.md`). *Print or save as PDF ...* (same places) opens the browser's print dialog, where *Save as PDF* makes the file: it prints a page of its own made from the same rows (not the screen, which draws long lists in parts), with the view, the day, the count and the filters on top (a filter that names a private area or a plan kept in one is left out, and the words of the search are printed only when no task of such an area has them), the groups and the cells in the words the view shows, a section for each group and a table of the tasks, black on white whatever the theme; nothing else of the page is on paper. In the page without the hub it also saves the view as one long PNG, the same sheet as for the printer; the hub's page does not offer it, because drawing goes through an image with a `data:` address and its policy keeps `img-src 'self'`.
- **Marking in every view.** Tasks are marked in the list, the board, the plan, the inbox and the saved views, the same way: `x` marks (or unmarks) the selected task, a click with `Shift` marks instead of opening, from the task marked last (else the selected one) to this one along what the view shows, or this task alone, and a second one on an end of that range takes the range back; `Escape` clears the marks. A click with `Ctrl` (`Cmd` on a Mac) opens the task in a new tab, as a link does, and marks nothing. The list also has its boxes, for many at once: `Shift` with a click on a box takes the range, dragging over the boxes (mouse, pen or finger) marks all it passes, and a drag that starts on a marked box takes marks off. On a row `Space` marks (Enter opens it), `Shift` with the up and down arrows grows and shrinks a range, and `Ctrl`+`A` marks all that is shown. A box in the head of the list marks all shown, one at each area, column of the board, stage of the plan and group of a saved view marks that group; a dash in it says that some are marked. There is one marking for all views: what is marked in the board is marked in the list. What a view does with the marks (Export, the context menu, `x`) concerns the marked tasks it draws now; a mark of a task it does not draw (another plan, a folded column, a closed cell) stays and is left alone. The list takes the marks of tasks its filter hides, and says so. A marked card or entry has its ground in the accent colour (the bar of the selected one stays its own) and the word "Marked:" for a screen reader. Outside the list a strip says how many are marked here (and how many in other views), with *Change them in the list* (the bar that changes many tasks at once stays there) and *Clear marks*. An entry of a saved view is a target of the context menu as a task (its own entries, like a card of the board); the head of its group stays the target for the group. Tiles (the numbers of Today, areas, plans) are not marked: they stand for their tasks in the context menu. Any number of tasks can be marked, copied and exported; a change of more than 100 (50 for a move to another area) is written in several requests, with one message and one way back. If one of them fails, the message says how many were written, and the others stay marked.
- **Copy from the context menu.** A right click (or the menu key, or `Shift`+`F10`) on a task (a row, a card) has *Copy as Markdown*, *Copy as CSV* and *Copy as JSON*: that task, or the marked tasks of the view when it is one of them. On an area of the overview, the plan chosen in the Plan view or a group of a view the same entries copy the tasks it stands for. So do the numbers of the Today page (ready, doing, blocked, estimated): the tasks the number counts under the filter that is on, the same its panel lists. The rules of the button *Export* hold (a task of a private or unclassified area only after the question, no id of a plan kept in an area that was not let go).
- **Moving by drag.** In the tasks behind a number of the Today page, a row can be dragged onto an area: the other areas show as places to drop, the engine is asked first (a dry run: the new id, how many places follow, a taken name, a change of the data class), and only the confirmation moves the file, under the version that was shown. If the row is one of several marked tasks, they go together. Without a mouse, the key `m` on a task or the button beside it opens the choice of the area. On a touch screen a finger or a pen drags by the grip (the dotted mark) on a row of the panel, on a card of the board, on a card of a view and on a card of an opened matrix cell; the places count after the finger has gone 24 px, and what the finger lets go over takes the drop (an area, a column, the strip for finishing).
- **Repo status.** *Tasks › More views › Repo status* (`#view=repostatus`) is a light for each repo of your tiles (the same data as `:Terminal repos` of terminal.nvim): the checkout (clean, files changed, commits ahead of or behind the remote, also the changes of other sessions in a shared checkout) and the CI of the newest pushed commit (green, RED, running, queued, cancelled, skipped, no run); with several workflows the worst state wins. *Waiting for approval* is a state of its own, not red: the runner guard of testing.nvim refused the job of a commit of a public repository that is not approved yet; the row shows the command that approves it (`testing ci trust <owner/repo> <sha>`) with a button that copies it. *Open the run* opens the run on github.com in a new tab. Every state has its own sign and word, so the light is never a colour alone, and what needs a look comes first (red, then waiting for approval). The hub asks `git` and `gh` in the folder of the tile, `git` at most every five seconds and GitHub at most once a minute for each repo; the view asks again every quarter of a minute while it is in view, and *Ask again now* reads the checkouts at once. `gh` uses its own login, the app reads no token. Without `gh`, without a login or offline the row says so in words instead of failing; `TASKS_DESKTOP_NO_GH=1` in the environment of the hub makes it never ask GitHub. The web variant has no hub and does not offer the view.
- **Reminders.** *Office › Reminders* lists the open tasks with a `remind` day, the earliest day first; below them, under *Due*, the open tasks with a `due` day and no reminder; and folded away under *Finished* the reminders of finished tasks and the finished tasks that had a due day (read when you open it, the 100 newest finished). A reminder is shown with the time of day and the addresses of `remind_to` when a reminder has them; one whose day has come is marked *due*. Tick some (or *All*, *The due ones*; the finished ones only while their part is open), give one e-mail address and *Show the mail*: the hub writes the mail (day, title and id of each task, nothing of its text) and the page shows it word for word before anything is sent. What is sent is exactly the mail that was shown: if a task was renamed or moved meanwhile, the hub sends nothing and the view asks you to look at the mail again. Only tasks of `public` and `internal` areas are ever in a mail; a task of a private area or of one without a class is left out, and the preview names it with the reason. Sending needs the mail account of the hub: without one the view shows the mail, says that this hub cannot send, offers to set one up, and sends nothing. The web variant lists the reminders and says that sending needs the desktop app.
- **Other calendars.** *Other calendars ...* in the calendar and in the day plan of Worktime adds an `.ics`
  file or a published calendar link (for example the one Outlook makes under *Publish calendar*) as a source of the
  vault, on this PC. Its events stand beside your own entries: in the month, in the row of whole days and in the hour
  grid of the week and the day (in Worktime in the hour grid only), dotted, with the name of their calendar and a symbol
  you choose for it (Outlook, Zoom, Google or a plain calendar, drawn by the page itself). An event with an `https` link
  (to join the meeting, or its page) has it beside it, in a short block of the hour grid only in its details. They are
  only shown: nothing of them is written into the vault. Each source has a switch, which this browser remembers, and
  says how old what you see is; one that cannot be read says why and keeps what was read before. The page looks again
  every 5 minutes, the hub asks a link every 15; *Read again* asks at once. A click on an event opens its details, with
  its link when it has one. *Take over as an entry ...* there (or the key `t` on the event) opens the form of a calendar
  entry with its title and its time; only when you save it is it written into the vault, with the name of its calendar as
  its source (`ics.outlook`). It then counts like an imported entry until you change it by hand, and the event is marked
  as taken and not offered again. An event of a whole day or without an end cannot be taken over
  as an entry. *Take over as a meeting ...* in the details opens the form of a new meeting with the title, the time and
  the link of the event; the place and the people are not read from a calendar. The meeting remembers the event, so a
  second time the button opens the meeting that is there; a later change of the event does not change it. A calendar
  stays on this PC until you switch on *On paired phones* for it in the dialog: then a paired phone may read the events
  of the next days, each with its time, title and `https` link and the name of the calendar, no description and no
  people. Switched off again, the hub tells a phone nothing of it any more. The link of a calendar is kept in the keyring of the system, not in a file ([SECURITY](docs/SECURITY.md#other-calendars-get-and-post-apitaskscalendars-get-apitaskscalendar_events)).
  **In the web variant** (Chrome, Edge) there is a file only, no link, because the page asks no network: *Choose the file
  ...* once, and this browser remembers it for this folder, as it remembers the folder. The bar says when the file was
  written and marks one of a week or more as old; for newer events export it again under the same name, and *Read again*
  (or the look every 5 minutes) shows them. After a restart the browser may want to be asked for the file again: *Read
  again* asks. A file inside the open folder is refused, so that the events do not get into the vault with it. At most 8
  files of 240000 bytes each; from a larger calendar export fewer days.
- **Worktime as a calendar file** (hub only). *Write as ICS file ...* in Worktime writes the calendar entries of the
  vault as an `.ics` file into a folder of this PC, for example a synchronised one: 30 days back to 90 days ahead unless
  you say otherwise. Others see only *busy* and the times; the titles go in only if you choose it (a title can name a
  customer), and tags, notes and people never. An entry without an end is left out, and the dialog says how many. The
  folder has to exist and lie outside the vault; the file is replaced in one step, so a failure leaves the one from
  before, and only an empty file or a calendar exported here is replaced: a document or another program’s calendar of that name stays as it is, and the page says so. *Write again when an entry changes* (off at first) makes the
  running hub look once a minute. The setting is kept per vault on this PC (`time_export` in `config.json`). The same
  from a terminal, without a running hub: `tasks-hub time export` writes the file set in the dialog,
  `tasks-hub time export <file.ics> [--titles=busy|full]` another one.
  In Outlook the file is opened or subscribed to (**not yet checked with a real Outlook**): classic Outlook opens it with
  *File › Open & Export › Open Calendar*, once, as a copy; to follow the changes, Outlook needs a web address
  (*Add calendar › From Internet* / *Subscribe from web*), such as the link of a synchronised folder that gives the file
  itself without a login. Whoever has such a link can read the file.
- **Worktime as an address on this PC** (hub only, off at first). The same dialog can switch on an address
  (`http://127.0.0.1:<port>/feed/<token>.ics`) that a calendar program on this PC subscribes to and asks again by itself.
  It answers while the hub runs, and only on this PC unless you open it to the local network (next point); the window of
  days and *busy* instead of the titles are as for the file. The address is a secret, kept in the keyring of the system: *Show the address* tells
  it, *New address* makes the old one dead at once, *Switch it off* forgets it. A program whose maker fetches calendars
  through a server of its own (Outlook on the web, and by all accounts the new Outlook) cannot reach it; the classic
  Outlook fetches by itself (**not yet checked with a real Outlook**). See
  [SECURITY](docs/SECURITY.md#calendar-entries-under-an-address-of-this-pc-get-and-post-apitaskstime_feed).
- **Calendar address in the local network** (hub only, off at first). Options › *Calendar address ...* has the same
  address, and lets it answer at one address of this PC in the local network too, for a phone or another PC there: choose
  it and press *Apply*. The way there is plain `http`, so whoever reads along in that network learns the address and the
  entries: only in a network you trust. The firewall of the PC may ask whether the hub may be reached. Your choice holds for
  that network only, which the hub knows by its router: in another one, or when the PC gets another address, nothing
  answers there, the tab says so and you choose again. A network without a router cannot be chosen. Never open to the internet.
- **Tasks, meetings and study time as calendars of their own** (hub only, each off at first). Both places, the dialog *Write as ICS
  file ...* in Worktime and Options › *Calendar address ...*, begin with the question *Which calendar*: the work time, the
  open tasks with a date (a due date is a whole day, a reminder with a time a quarter of an hour, both shown as free), the
  meetings (each date of a series on its own, no cancelled ones) or your private study time, which is never part of the
  work time. Each has its own file, its own address, its own days and its own choice between *busy* and the titles, so
  you can take one back without the others; what is set up is said beside its name. A file or an address of the work time
  from before goes on unchanged. From a terminal: `tasks-hub time export [<file.ics>] --calendar=work|study|meetings|tasks`.
  To have them in the classic Outlook (**not yet checked with a real Outlook**), switch the address of a calendar on, copy
  it, and add it under *File › Account Settings › Account Settings › Internet Calendars › New*; do the same for each one.
- **Mail account.** Options › *Mail account ...* sets up the SMTP server the hub sends mail through: server, connection (STARTTLS, mostly port 587, or TLS from the start, mostly port 465; never without TLS, and the certificate is checked), user name, sender address and password. The settings go into `config.json` as `mail`; the password only into the keyring of the system (the Credential Manager on Windows, the login keychain on macOS; elsewhere the tab says that the hub cannot keep one). It is never shown again: the tab says whether one is set, an empty field keeps it, *Delete the password* and *Remove the account* take it away. A hub without an account never asks the keyring. Each mail goes to one address, at most 60 in an hour, and a failure is one line without the server's address, the user name or the password.
- **Notice on this PC.** Options › *Messages ...* › *Notice on this PC for due reminders* (off at first) tells a due reminder with a notice of the system (popup and the system's sound) while a page is open: one with a time of day (`remind_at`) at its minute (late until the end of the day), the others together in one notice from 08:00 on, each reminder once a day (what was told is kept in the browser's storage, so a page opened again does not tell it twice). The browser asks for the permission when it is switched on; if it is refused the switch stays off and a message says where to allow it. It is the page's own channel: nothing leaves the PC, so the class of an area does not matter here, and it does not replace the hub's Web Push, the only way to a phone. A page that is closed tells nothing (without a page there is only the number on the tray symbol of `tasks-app`). A click on the notice opens *Reminders*.
- **Repo tiles.** The tab *Repos* (`g r`, *Tasks › More views*, or the palette) is a page of favourites: your repositories as tiles in groups under titles of your own. *New group* makes one (rename it, move it up or down, delete it after a question: its tiles stay in the other groups that hold them); *Add the repo* takes a folder (typed, picked from the folders below `REPOS_DIR` that the field suggests by name, or *Choose a folder ...* with the dialog of the system), names the tile after the folder unless you give a name, and puts it into a group. A tile shows the logo or icon of its repo (`logo.*` or `icon.*` in the root, `assets/`, `docs/` or `.github/`, then `favicon.*`, last the first image of the README), else the first letter of its name. A click on a tile opens the tasks of its area (the area of the same name as the folder, or the one whose `repo` in `areas.json` it is); its menu (*⋯*) renames it, copies it into another group, takes it out of one, deletes it everywhere, or opens its folder or Neovim in it on the machine of the hub. The mouse drags a tile to another place or group, a finger by its grip, and `Shift` with the arrow keys moves the tile under the cursor (left and right in its row, up and down into the row above or below). The tiles are of this device: the hub keeps them in `repos.json` (see Settings) and never sends a path to the page. The commits of these repos are counted for the figures of a period (the tile *Today*, *commits*, and *Period and sessions* of the statistics): your own only (`user.email` of each repo, and every address in `git config tasks.commitAuthor`), of all local branches, each once. *Choose repos* leaves repos out (kept in this browser); repos of the work are not read on a private machine and the page says how many were left out, as it names a repo it could not read.

## Build

```
cargo build --locked
cargo test --workspace --locked
```

The tests that talk to the real engine need Neovim >= 0.12, a tasks.nvim and a
lib.nvim checkout (found through `REPOS_DIR`, or `TASKS_ENGINE_DIR` and
`LIB_NVIM_DIR`). Without them they skip; `TASKS_DESKTOP_REQUIRE_ENGINE=1` makes
that a failure, as CI does.

A Rust test gets its folder in the temp dir from `Scratch` (`crates/hub-testkit/src/scratch.rs`), which removes it
when it drops, also after a failure or a panic; never from `std::env::temp_dir()` and a name of its own.
`node tools/check-temp-leftovers.mjs` counts what is left of `tasks-desktop-*`, `hub-testkit-*` and `tasks-web-*` in the
temp dir (`--dir` names another, which must exist) and fails if there is anything. CI gives the Rust job a temp dir of its
own (`TEMP`, `TMP`, `TMPDIR`) and runs the check on it with `--strict` after `cargo test`: then every entry counts,
whatever a test called its folder, except the `--allow`ed `nvim` and `nvim.0` that the real Neovim makes.

The Node and Playwright tests get their folders from `ui/web/tmp.mjs` (`testDir(t, label)` for one test, `tempDir`,
`tempRoot`), never from `mkdtemp` or a name of their own in `tmpdir()` (`ui/web/tmp.test.mjs` checks the sources). A
process makes one root (`tasks-web-run-XXXXXX`, `tasks-desktop-e2e-XXXXXX` for the hub's browser tests) and removes it
when it ends, however it ends (exit, uncaught error, SIGINT, SIGTERM; under Playwright, which handles Ctrl-C itself and
runs the global teardown, the root goes in the `exit` event that follows); a folder that cannot be removed is retried (in
a loop of `removeTree`: the `maxRetries` of `fs.rmSync` does nothing on this Node) and then an error, not a silent
leftover. `ui/web/e2e-cleanup.test.mjs` holds the cleanup of the hub's browser tests (a hub that does not start, a setup
that fails, the state file) to that without a real hub. CI runs these steps, and the install tests of `scripts/`, through
`node tools/run-with-temp.mjs -- COMMAND`: the command gets a new empty temp dir (removed also after a Ctrl-C or SIGTERM,
which the wrapper waits out), and the step fails when a `tasks-desktop-*`, `tasks-web-*` or `hub-testkit-*` is left in it.
That count is not strict, because Chrome, Playwright and Node keep caches of their own in the temp dir.

Debug and test builds carry line tables only (`[profile.dev] debug = "line-tables-only"`): backtraces keep file and line, but a debugger shows no local variables. For that, build once with `CARGO_PROFILE_DEV_DEBUG=full`.

## Settings

`config.json` in the config folder (`%APPDATA%\tasks-desktop` on Windows, or
whatever `TASKS_DESKTOP_CONFIG_DIR` names) may set `vault`, `vaults` (more
vaults, each a `name` and an absolute `path`: the Vaults menu of the page adds them and
chooses the one that is read), `active` (the name of that one), `nvim`,
`engine_dir`, `lib_dir`, `extra_areas`, `attach_dirs` (the folders *Image > From the clipboard of the hub* takes the newest screenshot from
when the clipboard holds no image, at most 8 absolute paths; none: only the clipboard; a change takes effect when the
hub starts again), `page_in_browser` (`true`: open the page in the browser although the shell is installed beside the hub,
and start no tray with the login; the way back, see "The window of its own") and `port`. It also holds `keep_running`, `upload_max_mb`, `reminders`, `meetings`, `engine_vars`, and what the page writes: `mail`, `calendars`, `time_export`, `time_export_calendars`, `time_feed`, `time_feed_calendars`. Unknown keys are refused.
Every path falls back to an environment variable (`TASKS_VAULT`,
`TASKS_NVIM`, `TASKS_ENGINE_DIR`, `LIB_NVIM_DIR`, and `TASKS_DESKTOP_PORT`
for the port) and then to a search; a value that is set decides, a wrong one
is an error and no quiet fall back. The hub says which source it used.

`repos.json` in the same folder holds the repo tiles of this device: each repo with its folder (an absolute path, of
this machine only) and its name, and the groups with their titles and tiles. The hub is its one writer (from the page,
through the tab *Repos*); a file that cannot be used does not stop the hub: the tab is empty and says why, and the
first change keeps the old file as `repos.json.invalid` beside the new one. At most 200 repos, 50 groups, 80
characters for a name or a title, 256 KiB.

### Open in DocMap (docmap-desktop)

A task that names a place in code gets the button *Open in DocMap* in its detail (no menu or palette entry).
A task names a place in one of two ways: a fenced block of the language `code-ref` in its text (the schema `code-ref/1`
of appkit: `repo`, `file`, `lines`; `tasks.nvim` writes it from a marked piece of code), or, older, a ref
`<file>:<first>[-<last>]` of its `refs`. A click starts docmap-desktop at the function that holds the line
(`docmap-desktop --open-at <repo folder> <file>:<lines>`; its `docs/USAGE.md`, "Opening the map at a file and line").

What the hub checks, so that the page sees no path of this computer and nothing from outside is trusted: the page
sends only the task and the number of the place; the hub reads the place again from the text the engine hands over
(a block that fails the rules of the schema is not a place: a path that is not repository-relative in the one
spelling, `..`, a drive, `~`, `$`, `%`, a backslash or a colon in it; more than 64 KiB; an unknown `schema`), finds the
repo among the **repo tiles** of this device by the name of its folder (two folders of one name: refused; a ref without
a repo needs exactly one tile that holds the file), checks that the file is a plain file inside that folder (a link
that leaves it is refused), and starts the program with the folder and `<file>:<lines>` as two arguments of their own
(no shell). docmap-desktop is found as the family finds ai-desktop (the manifest of its installer; the hub does not
start it from its checkout). The button is there only for a place the hub can open: neither docmap-desktop nor a
generated page (below), a repo that is no tile, or a file the repo does not hold: no button. At most 8 places are read;
with several, each button names its place.

**Without docmap-desktop** the button opens the page docmap.nvim generated in the repo, in the default browser:
`<repo>/<out_dir>/index.html`, where `out_dir` is the one of the `.docmap.json` of the repo (default `docs/map`, as
docmap-desktop reads it; an `out_dir` that is not a plain relative path means no page). `GET /api/tasks/docmap` names
the way of each place that opens (`way`: `app` for docmap-desktop, which wins where it is, or `page`), and a repo
without a generated page gets no button, so none is dead. A `code-ref` block that names `docmap.node` opens the page at
that node (`#tab=tree&id=<node>`; a node longer than 128 bytes, and any ref of the form `<file>:<lines>`, open the page
without a fragment: only docmap-desktop resolves a file and a line to a node). The hub hands the repo folder and the
fixed relative path to `appkit_hub::browser::open_index_html`, which opens that one file name below the folder
(a plain path, no link out of the folder) and builds the `file:` link itself; the page of the hub never gets a path or
a link. The work machine (`NVIM_MACHINE_ROLE=workstation`) shows no such button.

The web variant has no hub: it offers no button.

### CI state of the commits (testing-desktop)

A task with `commits` has the button *Show CI state in testing-desktop*, in its detail and in the details of a finished
task. It starts `testing-desktop open --commits <repo>@<sha>,...`, whose page reads the runs of each commit; the hub
asks GitHub nothing and writes nothing, so the field `ci:` of the task stays as it is. Sent are the entries of the form
`<repo>@<sha>` (7 to 40 hex digits), at most the last 20. Without testing-desktop, or with one that does not know
`open --commits` yet, the page says so and names the next step (install or update it). The web variant and a paired
phone have no such button.

### Affects: the places in code of a task

The field *Places in code* of the detail holds the places a task is about, comma-separated, each
`[<repo>:]<path>[#<function>]`: the id of a node of the docmap map of the repo and, behind `#`, a function in it
(without `<repo>` the repo of the area; `appkit:` alone is the root of a repo). The engine checks each place when it is
written (the frontmatter field `code:`, capability `code_places`). Below the field, the section **Affects** shows them
by repo: the repo as a chip with its link to GitHub, the places with *In docmap* (the generated page of the repo at the
node, opened by the hub in the default browser, as for *Open in DocMap* above), the mark *outdated* where the map of
the repo no longer names the place (moved, renamed or gone: the hint says so), and the file on GitHub. Each link opens a
new tab.

The engine resolves the places (`code_places`): the repo of each place, whether `<repo>/docs/map/module_map.json` below
the folders of the repos names it, and its address on GitHub: the repository from `commit-links.json` of the vault (see
the reports above), else from `meta.repo_url` of the map; the page computes none of it and draws an address only when it
is one of `https://github.com/`. *In docmap* is there only where the hub can open the page: the map names the place, a
repo tile of that name is on this device with its generated page, and this is not the work machine. The hub opens only
a place the engine names for that task; the page sends the task and the place as written, never a path.

- `GET /api/tasks/code?id=<task>`: the places of the task, each `{ place, repo, path, name?, docmap, github?,
  github_file?, open }` (`docmap`: `found`, `stale` or `no_map`; `open`: the hub can open its page here). A paired
  phone reads the places of a task of a released area, never with `open`: the phone page shows them read only, with
  GitHub (a task entry carries `code` to a phone, so the page asks only for a task that names places).
- `POST /api/tasks/code_open` `{ "id", "place" }`: open the generated page of the place's repo at its node (`#tab=tree&id=<path>`).
  Not for a phone.

The web variant and the phone page show the same list read only, with GitHub (in the web variant from
`commit-links.json` of the folder) and without *In docmap*: the browser holds no repos, a phone opens nothing on the PC.

### AI functions (ai-desktop)

AI does not push itself forward. The page offers its AI functions (handing a task to an agent of ai-desktop) only
where the hub finds ai-desktop on this computer (installed, or running), and the switch *Options > Behaviour ... > Show AI
functions* turns them all off: no button in a task, no menu entry, no command in the palette. The switch is kept in
the browser (`tasks-desktop.ai`) and is on unless you turn it off. Where ai-desktop is not found there is nothing to
switch: the box is greyed out and says why. The web variant has no hub to ask and shows no such entry. The hub finds
ai-desktop through the discovery of the family in appkit (`docs/FAMILY.md` there): installed is the manifest its
installer writes (`%LOCALAPPDATA%\appkit-family\installed\ai-desktop.json`), running is its `hub.json` with a live
process. Only files are read, at the start of the page and whenever its window gets the focus.

**Paste an intent.** *Work > Paste an intent ...* (also in the palette, also in the web variant) takes what another
app hands over as a document `wkd-intent/1`: testing.nvim or testing-web copy "make a task from this finding" or "show
this task" to the clipboard, or save it as a file. Paste it into the field (Ctrl+V; the page does not read the
clipboard by itself) or choose the file, then *Check*. A finding opens the new-task form filled in (title, area, kind
*bug*, the tag `testing`, the refs of the finding, its run as a link, its excerpt as the context): look at it, change
it, and *Create* makes the task; nothing is written before. The same finding a second time is not a second task: the
page names the task that holds it and offers to open it. "Show this task" opens the task. An intent is checked like any
text from outside (its size before it is read, then the rules of the schema by the engine: only the actions of tasks,
no private class, no absolute path); what is refused is told with the reason. See `docs/SECURITY.md`.
Another app of the family can bring you here: testing-desktop copies a finding and starts `tasks-desktop open
--intent`, which opens the page in the browser with this dialog open (press Ctrl+V), and `open --task <area/slug>`
opens the page at a task. Such a link only names the dialog or the task; the intent itself is never in a link.

**Suggest fields.** The new-task form has *Suggest fields ...* (where the AI functions are offered): write a few lines
(a note, a piece of a mail, a thought), *Suggest*, and ai-desktop proposes title, area, kind, prio, effort, value,
tags, category, plan, summary and acceptance. They only fill the form; every field stays editable, and the task is made
with *Create* as always. The hub sends the text with the values of the vault (areas, kinds, categories, the tags of the
tasks, the plans: asked of the engine by the hub, the page names none) as a job of the kind `draft-task`
(`docs/JOBS.md` of ai-desktop, "Drafts"); the area is not chosen yet, so the text counts as private: a model of
ai-desktop on this machine answers at once, any other only after you said yes in the form (*Send*). *Do not send*, or
closing the form while it asks, sends nothing and puts the waiting job away in ai-desktop, so that it does not stay in
its dashboard. A value that is not one of this vault (a tag nobody uses, a plan that is gone) is left
out and named under the form.

**Split into tasks.** The plan view has *Split into tasks …* for the chosen plan (where the AI functions are offered):
ai-desktop reads the plan and the list of its tasks, open and finished, and proposes the tasks still missing to reach
its definition of done (`kind: split-plan`, `docs/JOBS.md` of ai-desktop, "Splitting a plan"). The drafts stand in a
dialog with a box each, none ticked; a draft of the wrong form is shown with its reason and cannot be ticked. *Create
the ticked* asks once, and a phase the plan does not have yet asks on its own ("add it to the phase order?"; without
the yes the drafts of that phase are not made). Each ticked draft is made through the engine (`new` with plan, phase,
summary and its acceptance, then `blocked_by`), in order; `#N` in its `after`/`blocked_by` becomes the id of draft N.
A draft the engine refuses is refused alone, with its reason in the dialog; the others are made. A private or
unclassified area asks before it goes to a model that does not run on this machine; a no, or closing the dialog while it
asks, puts the waiting job away in ai-desktop (it does not stay in its dashboard).

**Questions for a learning path.** A path with fewer than 8 questions in its self check has *Suggest questions …* (where
the AI functions are offered). It first shows the exact text that would go to ai-desktop: title, goal, points and the
questions there are, no notes, results or links. Only the button below it sends the text
(`kind: path-questions`, `docs/JOBS.md` of ai-desktop). The proposals come back unticked, each with the point it is about;
the ticked ones are added below the questions of the path, and the toast takes them back. If one area of the path is
private or not classified, a model that does not run on this machine is asked only after a yes. An ai-desktop that is
older than this kind says that it needs an update.

**XP and rewards for a learning path.** With XP and levels shown, a path has *Suggest XP and rewards …* (where the AI
functions are offered; engine capability `path_xp`). It shows the exact text that would go to ai-desktop first: title,
goal, the points with their XP, planned hours and notes (400 characters of each, never the *Ergebnis* you wrote into an
exercise), and the levels. The button below it sends the text (`kind: path-xp`, `docs/JOBS.md` of ai-desktop). XP come back
for the points that carry their own (not for a parent or a point that became a task), each with a short reason, and a
reward for each level that is not granted yet. Every value stands in a field you can change, beside the one the path has,
and unticked; *Tick all* takes them together. The ticked ones are written at once, all or none, and the toast takes them
back. A point or level that changed meanwhile is said and left alone. A private path asks first, as for questions.

**Hand to an agent.** The button *Hand to an agent ...* in the detail of a task (also in its float, its context menu
and the palette) opens a small choice: *Only fill in* (the default; the job stands ready in the dashboard of
ai-desktop) or *Run at once*, kept for the next time, and for a finished task *Review against the acceptance*, for a
task that waits for a decision *Prepare the decision*. A line says whether the area is private or not classified:
then ai-desktop sends it to a local model only, or asks first. The hub reads the task file and sends it with id, title,
area and vault to the job intake of the running ai-desktop (`POST /jobs`, `docs/JOBS.md` of ai-desktop), after its
`/health` answered with the instance of its `hub.json`; the control secret stays in the hub. The page says the job
(*Handed to ai-desktop (job ...)*) or why it did not go (ai-desktop not running, refused, a file over 256 KiB). One
task at a time: while several are marked the button is off and says why. The hub runs in the background and may not
bring another program to the front, so by default Windows only flashes the button of ai-desktop in the task bar; the
tick *Open the dashboard of ai-desktop afterwards* (off by default, kept) opens a tab of the browser at the dashboard
of ai-desktop with the job selected (`http://127.0.0.1:<port>/#job=<id>`).

**With files of repositories.** *With files of repositories (local model only) ...* in the same dialog lists the files
the task names in its refs and code blocks, if they lie in a repository below `REPOS_DIR`. Tick what should go along,
choose one of the models ai-desktop runs on this machine, and the task goes there with these files. They never go to any
other model: without a local one there is nothing to send to. Files that may hold a login or a key, files git does not
track, links out of the repository and files over 128 KiB are listed with the reason and cannot be ticked. A file that
changed since you looked stops the hand-over. The answer is shown as plain text in the dialog and saved nowhere; closing
the dialog ends the job. What is checked is in [docs/SECURITY.md](docs/SECURITY.md).

**What the agent does.** An agent of ai-desktop claims the task under its own name `ai-desktop:<job>`; the list, the
board and the detail mark it *agent* like any other claim (no colour of its own), and the detail links *Open the job
in ai-desktop* while ai-desktop runs. When the list comes again the page says what an agent did since: it took a task,
finished it (*Finished by agent ...*), gave it back, or its claim ran out (a claim of an agent that ran out stays
named in a quiet mark: the agent stopped without giving the task back). Nothing is asked of ai-desktop for that: the
page reads the claims and the status the engine writes, as with every change of the vault. With *Show AI functions*
off the mark stays (it says who holds the task), the link and the messages do not.

**Check against the acceptance.** A finished task (the dialog of a finished one in the list under the open ones) has
*Check against the acceptance ...* while the AI functions are shown. The hub reads the finished file from the Backlog
through the engine (with its `commits` and `done_in`) and sends it to ai-desktop as a job of the kind `review-done` that
runs at once; the agent only reads (`docs/JOBS.md` of ai-desktop, "Reviews"). The dialog *Review against the
acceptance* says where the job stands (you may close it: the job stays in ai-desktop) and then shows the review as a
proposal: nothing is written until *Adopt*, which writes it into the finished file as its section `## Prüfung` (an
earlier one is replaced; the rest of the file stays) through the engine's operation `set_section`, with an undo in the
message. A follow-up task the review proposes is created only with *Create the follow-up task*, as an open task of the
same area. The engine checks the answer (`agent_answer`, the rules of `:Tasks agent` in tasks.nvim): a block of
another kind, a second section of the task's level or a control character is refused with its reason.

**Prepare the decision.** A task that waits for a decision (`status: decision`) has *Prepare the decision ...* in its
detail and its context menu while the AI functions are shown. Its file goes to ai-desktop as a job of the kind
`prepare-decision` that runs at once; the agent only reads (`docs/JOBS.md` of ai-desktop, "Decisions"). The dialog
*Prepared decision* shows the proposal (options with their consequences, a recommendation, open assumptions) and the
questions as a proposal; *Adopt* writes `## Vorschlag` (an earlier one is replaced) and `## Offene Fragen` only when the
task has no questions of its own (the dialog says so otherwise), through `set_section`. The status stays `decision`:
you decide in the questions of the task, as always; no button decides for you. The engine checks the answer the same
way (a proposal first, then only questions that read as questions of the engine).

**Summary of a hand-over.** A task handed over with *Run at once* (*Hand to an agent ...*, the kind `handoff`) is
watched by the page while it is open. When the run ends well, ai-desktop gives a short summary (`docs/JOBS.md` of
ai-desktop, "Summary of a hand-over": done, commits, checks with their verdict, what is open; at most 4 KiB, cleaned of
paths and control characters), and the dialog *Summary of the hand-over* shows it as a proposal, as text, never as HTML.
Nothing is written until *Adopt*, which writes it into the task as its own section `## Agent-Verlauf (Job <id>, <date>)`
through `set_section` (its four headings one level down; a later job adds a section of its own), with an undo in the
message. The full stream of the run never goes into the task. A run that failed or was stopped has no summary; one that
ended without a usable summary says so in a message. The watch lives with the open page: after a reload the job stays
in ai-desktop and the summary is not offered again. The hub checks the summary once more before the page sees it (job,
date, size, control characters, the four headings in order); the engine is not asked, it takes the section as it is.

<!-- connections:begin (written by the app-icons tool of the workshop; change integrations.json there, not this block) -->
## Connections

![tasks-desktop: what it uses and what uses it](assets/graphs/tasks-desktop.png)

**Uses**

- [appkit](https://github.com/WKDSteve/appkit): tasks-desktop is built on appkit: guard, pairing and install (`appkit-core`, `appkit-hub`), the page kit (`appkit-ui`, `appkit-web`) and the phone side (`appkit-mobile`). ([picture](assets/graphs/pair/tasks-desktop--appkit.png))
- [tasks-mobile](https://github.com/WKDSteve/tasks-mobile): The hub of tasks-desktop serves the phone page of tasks-mobile under `/m/`; `mobile.lock` pins the commit that is built into it. ([picture](assets/graphs/pair/tasks-desktop--tasks-mobile.png))
- [tasks-web](https://github.com/WKDSteve/tasks-web): The web workflow of tasks-desktop builds the page as one HTML file, tests it and publishes it to the repository tasks-web. ([picture](assets/graphs/pair/tasks-desktop--tasks-web.png))
- [tasks.nvim](https://github.com/WKDSteve/tasks.nvim): tasks-desktop runs tasks.nvim as its engine, pinned in `engine.lock`: the engine is the only writer, the app shows and sends operations. ([picture](assets/graphs/pair/tasks-desktop--tasks.nvim.png))
- [testing-desktop](https://github.com/WKDSteve/testing-desktop): `tasks-hub testing link` pairs the tasks hub with the testing hub as a device, so a phone of tasks can start a test run. ([picture](assets/graphs/pair/tasks-desktop--testing-desktop.png))

**Used by**

- [hub-desktop](https://github.com/WKDSteve/hub-desktop): hub-desktop shows tasks-desktop as a tile and starts it, native or as a web app. ([picture](assets/graphs/pair/hub-desktop--tasks-desktop.png))
<!-- connections:end -->

## Release channels

The rolling build has one channel, `latest`: the newest commit of `main` whose CI is green, rebuilt after every
green CI run and only ever moving forward. Releases are separate (`vX.Y.Z`). The channels an app has switched on
are the `channels:` line of the prepare step in `.github/workflows/rolling.yml`; `nightly` (the tip of `main`) and
`stable` (a `latest` that has stayed up for 14 days) are not switched on.
