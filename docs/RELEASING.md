# Releasing

A release is a deliberate act that ends with a person trying the result. The workflow
[`release.yml`](../.github/workflows/release.yml) makes a **draft**; nothing is published by a
machine.

## What a release holds

| File | What |
| ---- | ---- |
| `tasks-hub-X.Y.Z-x86_64-pc-windows-msvc.zip` | the program for Windows, with its engine |
| `tasks-hub-X.Y.Z-x86_64-unknown-linux-gnu.tar.gz` | the program for Linux, with its engine |
| `tasks-hub-X.Y.Z-aarch64-apple-darwin.tar.gz` | the program for macOS on Apple silicon |
| `install.ps1`, `install.sh` | the install scripts of appkit's release-kit, stamped for this tag: they install exactly this release |
| `uninstall.ps1`, `uninstall.sh` | the scripts of `scripts/` at this tag |
| `SHA256SUMS` | the checksum of every file above |

The rolling build `latest` ([`rolling.yml`](../.github/workflows/rolling.yml)) carries the same
scripts, stamped for `latest`, beside its programs (`tasks-hub-windows-x86_64.exe`, `tasks-hub-{triple}.tar.gz`) and the shell of Windows
(`tasks-app-windows-x86_64.exe`, built in the Windows leg before the hub, which gets its SHA-256 and installs no other shell; listed in `SHA256SUMS`, `expect: 4` in `publish`; a
shell that does not build makes the leg red and `latest` stays what it was). The shell is not started by any check (its window is a GUI):
the hub's `--version` carries the build stamp, the shell is looked at as a file (`test -s`) and by its checksum. The install scripts of
the release-kit install the hub program only; the shell is installed by `tasks-hub install` from the folder that holds it
(`README.md`, "The window of its own"). `release.yml` does not carry the shell yet. `rolling.yml` takes the actions `prepare`
and `publish` of the release-kit, `release.yml` takes `publish` (its own `check` decides), both by
the commit of the appkit tag that `Cargo.lock` pins;
`tools/check-appkit-pin.py` fails when the two disagree, so a raised appkit tag raises them too.

The native shell with a Setup (`*-setup.exe`, and, if they return, `.dmg` and a Linux package) is the Tauri task; this
workflow gets a `bundle` job when it exists. The scripts stay in any case: they are the way for a
person without administrator rights or with a program that is not signed.

## Steps

1. **Main is green** (the `ci` workflow, all jobs), the engine pin `engine.lock` is the one you mean.
2. **Bump the version** in `crates/tasks-hub/Cargo.toml`, in its own commit, and land it on `main` with `testing ci land <sha>` (a direct push of `main` is
   refused by the pre-push hook: the commit goes to a branch `ci/<name>`, and `main` moves on after its CI is green). The tag
   must be `v` plus exactly that version; the workflow refuses otherwise.
3. **Wait for the CI of that commit.** The workflow looks for a green `ci` run of the very commit
   that the tag points at and stops without one. On `main` a started `ci` run is finished, never cancelled by a
   newer push; the verdict of a commit is the first completed run that contains it (a newer run may take over the
   jobs an older one had green), and the rolling build builds the newest green commit.
4. **Tag and push:** `git tag vX.Y.Z && git push origin vX.Y.Z`. The workflow
   - checks the tag, the version, that the commit is on `main`, the green CI, and that no published
     release of the tag exists (`check`),
   - builds the interface and then the program for Windows, packs it, unpacks it again in
     another folder to ask it for its version, and runs the install script of the release-kit and
     the uninstall script against it in a folder of their own (`build`, rule `NREL-12`),
   - installs that very archive on a throw-away Windows of GitHub, asks the program for the version of the tag and
     takes it away again (`smoke`, [`scripts/test-install.ps1`](../scripts/test-install.ps1)); an archive that does not
     install stops here, before there is a draft. The CI of every commit does the same with an archive of its own build,
     packed by the same script (`tools/pack-windows.sh`), and shows that a broken one is seen (`scripts/test-install-red.ps1`),
   - makes the draft with the notes of `.github/release-notes.md` (`{tag}` in them becomes the tag; the
     notes stay on the page when it is published, so they say nothing about being a draft) and adds the
     archive, the stamped install script, the uninstall script and `SHA256SUMS` (`publish`).
5. **Open the draft on a clean user account.** The files of a draft can
   be downloaded only by people who may write to the repository (logged in, in the browser), so the
   script cannot fetch them by itself yet: download the archive, `SHA256SUMS` and
   `install.ps1` into one folder and run `install.ps1 -File <the archive>` there
   (the sums are found beside it). Start the hub, run it again (repair), run `uninstall.ps1` with and
   without `--purge-settings`. The download path of the script (no `-File`) is tried after
   publishing, once, with the line of the notes. A green build is not a program that was
   tried (`NREL-07`). Do this in a normal terminal of the user, not from an agent session
   (`WIN-03`). A build machine that runs elevated needs `-AllowElevated` (PowerShell) for the
   scripts; a user session does not and should not.
6. **Publish the draft** within about a day (`NREL-09`). If the tree moved on, delete the draft and
   the tag and cut again from `main`.
7. A **published release is never cut again** (`NREL-10`): a mistake is fixed in the next patch
   version.

## When something is wrong

- *the tag says X but Cargo.toml says Y*: bump the version (step 2) and tag again; delete the tag
  first (`git push origin :refs/tags/vX.Y.Z`).
- *no green CI run for the commit*: the tag points at a commit CI has not passed. Wait, or fix.
- *a release exists already*: delete the draft in GitHub (a published one stays, see step 7).
- *a file is missing from the sums*: the `build` job failed; read it, delete the draft, tag again.
- *nothing happens after the tag*: the runner is not running; `runners.ps1 status tasks-desktop`.

## The runner

CI (`ci.yml`), the rolling build (`rolling.yml`) and the release (`release.yml`) run on the self-hosted Windows
runner of the maintainer (`runs-on: [self-hosted, windows]`, Git Bash by its full path); without it a push or a tag
stays "queued" (no red mark, discarded after 24 h). No workflow has a `pull_request` trigger: a pull request, from a
fork too, must never run its own workflow on that machine.

- The Linux leg (`ubuntu-22.04`, for an older glibc) and the macOS leg (`macos-latest`, arm64) of `rolling.yml` and
  `release.yml` build on GitHub-hosted throw-away VMs, which cost nothing for a public repository; each runs
  `scripts/test-install.sh` on the program it built. All three legs are required (macOS since 2026-11-30, after 31
  green rolling runs in a row): a red one stops publish (the one exception: a macOS job GitHub has no runner for is not
  waited for, job `wait` with appkit `release-kit/wait-legs`; the rolling build then keeps the macOS file of the earlier
  build, whose commit its page names, `tools/rolling-files.py`), and a release draft is never cut without one of them; the
  macOS program has never been started on a real Mac. `tools/check-rolling-workflow.py` (CI job `hygiene`) keeps the
  guards of these legs in `rolling.yml` and `release.yml`. The CI of a commit (`ci.yml`) still builds and tests only Windows.
- The other sources (the engine at the pinned commit of `engine.lock`, appkit through Cargo and pnpm) are public
  and read without credentials. There is no token secret.
- `release-kit` of appkit runs on the runner from v0.23.1 on (Git Bash by its full path); the apps pin it by the
  commit of the tag that `Cargo.lock` pins.
- The repository is public: installing is an anonymous download in the browser (the zip or program and `SHA256SUMS`, checked
  with the one-line check; no `GH_TOKEN`); see the notes of the release page and the release-kit README of appkit
  ("How a person installs on Windows").

## Not yet

Code signing (Authenticode, notarisation) and the updater key are separate decisions
(`TAU-10`); the scripts and the notes say that the program is unsigned.

## The engine in the program

A rolling build and a release carry their engine, so that a double click needs neither Neovim nor checkouts:
`tools/pack-engine.py` packs the Neovim of the system (`tools/nvim.lock` holds the build of each: Windows, Linux x86-64,
macOS arm64), cut down to its program (on Windows with `lua51.dll`) and its Lua runtime (at most 10 MB unpacked on Windows,
16 MB elsewhere, where the program is one static file), and
tasks.nvim, lib.nvim and a part of testing.nvim at the commits of `engine.lock`; `TASKS_HUB_ENGINE_BUNDLE` embeds the file, and the hub unpacks it
once below its configuration folder. What was set by hand (the settings, `TASKS_NVIM`, `TASKS_ENGINE_DIR`, `LIB_NVIM_DIR`)
goes first, what is found on the machine comes last. To open a file in an editor the hub looks for a full Neovim on `PATH`.

Neovim moves by hand, never by itself: read the release notes of the new version, change the version, the address and the
SHA256 in `tools/nvim.lock` (the release lists the sum of each file), and run

```bash
python tools/pack-engine.py --out target/engine-bundle/engine-bundle.bin
python tools/test-engine-bundle.py target/engine-bundle/engine-bundle.bin
```

The test compares `list`, `plan` and `next` of the cut-down Neovim with a full one, and `testing machines` of the bundle with
the whole testing.nvim of the lock. The job `engine-bundle` of `ci.yml` runs it on Windows and Linux.

Of testing.nvim only what `testing machines` (the pool of machines) and `testing call hello` need goes along: `TESTING_FILES`
in `tools/pack-engine.py`. It moves like the other two: `testing_commit` to a commit of `origin/main`, then the two commands
above; the test names a module the list lacks, whether one of its runs loads it or a packed file names it. `TESTING_ENGINE_DIR` goes
before the one in the program.

The hub asks for Neovim 0.12 or newer
(`MIN_NVIM` of appkit), for a Neovim of your own as well; the 0.10 of tasks.nvim is what the plugin needs inside an editor.
The licence of Neovim (`tools/neovim-LICENSE.txt`, from its tag) goes along as `NOTICE`, in the folder the engine is unpacked to. A run of test sheets takes a full Neovim from `PATH`: the cut-down one has no file types, syntax or plugins.

