-- .testing.lua -- what the test sheets of this repository run against (testing.nvim, docs/SHEETS.md there). The sheets
-- in TESTS/sheets only name an app; how it starts is here, under testing.nvim's trust gate. tasks-desktop has no Lua
-- spec: `testing sheets run --all` runs the sheets.
--
-- `ci`: the pipeline of `testing ci` / `testing ci commit` (testing.nvim docs/CI.md, "Native apps") as process steps, so
-- a commit is checked in a worktree of its own and never in the checkout other sessions work in. tasks-desktop has no
-- Lua spec, so `--quick` has no spec selection to make: the quick profile is the part of the pipeline that is cheap and
-- reaches every diff (format, the repository's own checks, svelte-check, vitest). The full profile adds clippy and the
-- Rust tests. A worktree has no `target/` and no `node_modules`: start the run with CARGO_TARGET_DIR set to the target
-- of the main checkout (cargo locks it), pnpm links from its store.
--
-- The profiles `browser-1`, `browser-2` and `browser-web` (never the default, `--profile=browser-1`) are what the CI
-- runs in the jobs browser, web and sheets, on this machine; three, since all of it in one ran past the 60 min
-- `ci commit` gives a run, and the browser tests of the hub alone took 49.9 of them under load. Each builds the hub
-- with the interface and the phone page; `browser-1` and `browser-2` run one half each of the browser tests of the hub
-- (`pnpm e2e` with E2E_SHARD 1/2 and 2/2; tools/check-testing-lua.lua holds the halves to the whole suite),
-- `browser-web` the web variant (the engine in wasmoon against nvim, `pnpm web:test` with TASKS_WEB_COMPARE, and
-- `pnpm web:e2e`) and the test sheets of the job sheets (`tools/browser-profile.py run-sheets`: the browser sheets
-- without the live and timing sheets and without CI_EXCLUDED, `--strict`). The tests take the engine at the pins of
-- engine.lock, cloned into target/engine/ (tools/browser-profile.py engine), as the CI does; the sheets take it as the
-- machine finds it (.testing.lua `sheets.apps`). `stage` copies the hub and setup-hub from CARGO_TARGET_DIR into
-- target/debug of the tree, where ui/e2e/hub.ts starts the hub (the sheets start setup-hub where its build put it,
-- `setup_hub` below). Not in it: the phone at the cable (`pnpm e2e:device`, needs adb and the phone) and the browsers
-- Firefox and WebKit of web:e2e when the Claude app hides %LOCALAPPDATA% (set PLAYWRIGHT_BROWSERS_PATH, CLAUDE.md).

-- On Windows pnpm is a shell script libuv cannot spawn, so the step starts the pnpm.cmd shim; elsewhere (a quick run in
-- WSL2) it is `pnpm`. tools/check-testing-lua.lua holds this to both systems.
local windows = package.config:sub(1, 1) == "\\"
local pnpm = windows and "pnpm.cmd" or "pnpm"
local exe = windows and ".exe" or ""

-- The setup-hub of the sheets is started where its build put it: CARGO_TARGET_DIR (a worktree builds into the target
-- of the main checkout), else target/ of the tree. target/debug of the tree is only a copy (`stage`), which a sheet run
-- outside the profile browser-web never refreshes: it then ran a stale program and judged it.
-- tools/check-testing-lua.lua holds every app to it.
local cargo_target = os.getenv("CARGO_TARGET_DIR")
if cargo_target == nil or cargo_target == "" then
  cargo_target = "target"
end
local setup_hub = cargo_target .. "/debug/examples/setup-hub" .. exe

-- the engine of the browser tests: the clones of `browser-profile.py engine`, never the checkouts under REPOS_DIR
local engine_env = {
  TASKS_ENGINE_DIR = "${root}/target/engine/tasks.nvim",
  LIB_NVIM_DIR = "${root}/target/engine/lib.nvim",
  TASKS_DESKTOP_REQUIRE_ENGINE = "1",
}

--- engine_env with the part `part` of the browser tests of the hub (E2E_SHARD, "1/2").
---@param part string
local function shard_env(part)
  local env = { E2E_SHARD = part }
  for k, v in pairs(engine_env) do
    env[k] = v
  end
  return env
end

local compare_env = {
  TASKS_ENGINE_DIR = engine_env.TASKS_ENGINE_DIR,
  LIB_NVIM_DIR = engine_env.LIB_NVIM_DIR,
  TASKS_DESKTOP_REQUIRE_ENGINE = "1",
  TASKS_WEB_COMPARE = "1",
}

return {
  ci = {
    default = "full",
    profiles = {
      fast = { "fmt", "control-chars", "process-starts", "color-literals", "testing-lua" },
      quick = {
        "fast",
        "lint-ps1-changed",
        "ui-install",
        "ui-check",
        "ui-lint-css",
        "ui-lint-legacy",
        "ui-test",
      },
      full = { "quick", "lint-ps1", "ui-build", "clippy", "rust-test", "hub-testkit" },
      -- the browser tests of the hub in two halves, and apart from them the web variant and the sheets (each of them
      -- alone stays well inside the 60 min of `ci commit`; one profile with all of it ran past them here)
      ["browser-1"] = {
        "ui-install",
        "mobile",
        "ui-build",
        "hub-build",
        "stage",
        "engine",
        "e2e-1",
      },
      ["browser-2"] = {
        "ui-install",
        "mobile",
        "ui-build",
        "hub-build",
        "stage",
        "engine",
        "e2e-2",
      },
      ["browser-web"] = {
        "ui-install",
        "mobile",
        "ui-build",
        "hub-build",
        "stage",
        "engine",
        "web-test",
        "web-build",
        "phone-build",
        "web-e2e",
        "sheets",
      },
    },
    steps = {
      fmt = { run = { "cargo", "fmt", "--check" } },
      -- this file itself: the pnpm steps name the right program on each system
      ["testing-lua"] = {
        run = {
          "nvim",
          "-n",
          "-i",
          "NONE",
          "--headless",
          "-u",
          "NONE",
          "-l",
          "tools/check-testing-lua.lua",
        },
        timeout = "1m",
      },
      ["control-chars"] = {
        run = { "python", "tools/check-control-chars.py", "--allow", "tools/neovim-LICENSE.txt" },
        timeout = "2m",
      },
      ["process-starts"] = { run = { "python", "tools/check-process-starts.py" }, timeout = "2m" },
      ["color-literals"] = {
        run = {
          "python",
          "tools/check-color-literals.py",
          "--root",
          "ui/src",
          "--tokens",
          "ui/src/palette.css",
        },
        timeout = "2m",
      },
      -- PSScriptAnalyzer as in the CI (one script, one version). It takes seconds, so quick runs it only when a .ps1 was
      -- changed. Without the module it skips itself; nothing is installed here.
      ["lint-ps1-changed"] = {
        run = { "scripts/lint-ps1.ps1", "-Changed" },
        when = { os = { "windows" } },
        skip_exit = 3,
        timeout = "3m",
      },
      ["lint-ps1"] = {
        run = { "scripts/lint-ps1.ps1" },
        when = { os = { "windows" } },
        skip_exit = 3,
        timeout = "3m",
      },
      ["ui-install"] = {
        run = { pnpm, "--dir", "ui", "install", "--frozen-lockfile", "--prefer-offline" },
        timeout = "10m",
      },
      ["ui-check"] = { run = { pnpm, "--dir", "ui", "check" }, timeout = "10m" },
      -- Biome useBaseline over the CSS of the page against .mwgrc (ui/biome.jsonc, ui/lint/baseline.check.mjs)
      ["ui-lint-css"] = { run = { pnpm, "--dir", "ui", "lint:css" }, timeout = "5m" },
      -- no new legacy web pattern in the page (modern-web-guidance, ui/lint/legacy-scan.baseline.json)
      ["ui-lint-legacy"] = { run = { pnpm, "--dir", "ui", "lint:legacy" }, timeout = "5m" },
      -- Three vitest workers instead of the four of vite.config.ts: under `ci commit`, beside other runs of this machine,
      -- the pool lost workers and one case of a changing file went red. The hosted CI and `pnpm test` keep four. Not two:
      -- under full load the suite took 250 s with four, 350 s with three and 460 s with two, of the 15 m below.
      ["ui-test"] = {
        run = { pnpm, "--dir", "ui", "test" },
        env = { TASKS_VITEST_WORKERS = "3" },
        timeout = "15m",
      },
      -- the interface is part of the hub binary (crates/tasks-hub/build.rs), so it is built before cargo reads it
      ["ui-build"] = { run = { pnpm, "--dir", "ui", "build" }, timeout = "10m" },
      clippy = {
        run = {
          "cargo",
          "clippy",
          "--workspace",
          "--all-targets",
          "--locked",
          "--",
          "-D",
          "warnings",
        },
        timeout = "40m",
      },
      ["rust-test"] = {
        run = { "cargo", "test", "--workspace", "--locked", "--exclude", "hub-testkit" },
        timeout = "40m",
      },
      -- the hubs with the fake engine and their limits of time, one after another (the CI runs two at a time, measured
      -- on its hosted runners only, not on a busy desktop); without it a change of the hub went out CLEAN while the CI
      -- was red (b47c6784, the call counts of detail_cache.rs)
      ["hub-testkit"] = {
        run = { "cargo", "test", "--locked", "-p", "hub-testkit", "--", "--test-threads=1" },
        timeout = "40m",
      },
      -- the profiles browser-*: the phone page goes into the hub (crates/tasks-hub/build.rs), as in the job hub of ci.yml
      mobile = { run = { "python", "tools/build-mobile.py" }, timeout = "10m" },
      -- the hub of the browser tests and the hub of the sheets (the example setup-hub), in one build
      ["hub-build"] = {
        run = {
          "cargo",
          "build",
          "--locked",
          "-p",
          "tasks-hub",
          "--bin",
          "tasks-hub",
          "--example",
          "setup-hub",
        },
        timeout = "30m",
      },
      stage = {
        run = {
          "python",
          "tools/browser-profile.py",
          "stage",
          "tasks-hub" .. exe,
          "examples/setup-hub" .. exe,
        },
        timeout = "2m",
      },
      engine = { run = { "python", "tools/browser-profile.py", "engine" }, timeout = "5m" },
      -- the browser tests of the hub in two parts (E2E_SHARD, ui/e2e/shard.ts, as the job browser of ci.yml in four):
      -- the whole suite with its one worker took 49.9 of the 60 min of a run under load
      ["e2e-1"] = { run = { pnpm, "--dir", "ui", "e2e" }, env = shard_env("1/2"), timeout = "60m" },
      ["e2e-2"] = { run = { pnpm, "--dir", "ui", "e2e" }, env = shard_env("2/2"), timeout = "60m" },
      ["web-test"] = {
        run = { pnpm, "--dir", "ui", "web:test" },
        env = compare_env,
        timeout = "20m",
      },
      ["web-build"] = {
        run = { pnpm, "--dir", "ui", "web:build" },
        env = engine_env,
        timeout = "10m",
      },
      -- the vault part of the Android app (ui/src/web/phone.ts), which e2e-web/phone-vault.spec.ts opens
      ["phone-build"] = { run = { pnpm, "--dir", "ui", "phone:build" }, env = engine_env, timeout = "5m" },
      ["web-e2e"] = { run = { pnpm, "--dir", "ui", "web:e2e" }, env = engine_env, timeout = "30m" },
      -- the sheets of the job sheets of ci.yml (tools/browser-profile.py: without live, perf and CI_EXCLUDED), strict
      sheets = { run = { "python", "tools/browser-profile.py", "run-sheets" }, timeout = "40m" },
    },
  },
  sheets = {
    -- playwright-core comes at the version of the e2e tests from ui/ (ui/package.json), the Chrome of the machine.
    browser = { playwright_dir = "ui", channel = "chrome" },
    apps = {
      -- The hub of a first start: no vault (the machine's TASKS_VAULT is blanked), a Neovim that is not there, its
      -- settings in a folder of the run, and the seams of the dialogs: the folder dialog "chooses" the run's folder,
      -- the file dialog a nvim.exe that does not exist, and the installation is written to a log, never run. Nothing of
      -- the user's profile is read or written.
      ["setup-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}",
          TASKS_VAULT = "",
          TASKS_DESKTOP_TAILNET = "",
          TASKS_NVIM = "${temp}/no-such-nvim.exe",
          TASKS_DESKTOP_INSTALL_DIR = "${temp}/bin",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/dialogs.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}",
          TASKS_DESKTOP_PICK_PROGRAM_RESULT = "${temp}/nvim.exe",
          TASKS_DESKTOP_INSTALL_LOG = "${temp}/install.log",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- The same hub with a vault: a copy of the synthetic fixture vault in a folder of the run with a learning path of
      -- its own (tools/sheet-levels-vault.mjs), the real engine as the machine finds it (TASKS_ENGINE_DIR, else the
      -- tasks.nvim checkout under REPOS_DIR; it must know `path_levels`), its settings in a folder of the run. The
      -- variables that name this machine's data (ui/web/nvim-env.mjs MACHINE_VARS) are blanked, so neither the hub nor
      -- the engine reads the real vault, its marker documents or the tailnet.
      ["levels-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-levels-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- `levels-hub` for the phone page (TESTS/sheets/phone-login-busy.sheet.lua): the page of mobile.lock built into
      -- the hub, the link of /m/ (TASKS_SETUP_HUB_PHONE), and appkit's guard of pairing, challenge and device session
      -- lowered to 2 a minute (TASKS_DESKTOP_TEST_EXCHANGE_MAX, read by a debug build only), so the second login of the
      -- phone gets 429.
      ["busy-hub"] = {
        build = {
          { "python", "tools/build-mobile.py" },
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-levels-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_SETUP_HUB_PHONE = "1",
          TASKS_DESKTOP_TEST_EXCHANGE_MAX = "2",
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/m/#pair=", as = "link" },
      },
      -- The same hub with the vault of the meetings sheet (tools/sheet-meetings-vault.mjs: the fixture vault and one
      -- meeting of lib.nvim/alpha that is over); everything else as `levels-hub`.
      ["meetings-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-meetings-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- The same hub with the contacts and meetings of the sheet contact-suggestions (tools/sheet-contacts-vault.mjs: a
      -- contact named by a link and by his address, two of one name, two of one address); everything else as
      -- `levels-hub`. The engine must know `participant_contacts`.
      ["contacts-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-contacts-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- `contacts-hub` for the phone page (TESTS/sheets/phone-finish-dialog-live.sheet.lua): the page of mobile.lock
      -- built into the hub and the link of /m/ (TASKS_SETUP_HUB_PHONE). Its vault is the one of the contacts sheet
      -- because that one comes with the data classes of the areas (`areas.json`): a phone is shown the tasks of a
      -- classified area only, and `busy-hub` has none.
      ["phone-hub"] = {
        build = {
          { "python", "tools/build-mobile.py" },
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-contacts-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_SETUP_HUB_PHONE = "1",
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/m/#pair=", as = "link" },
      },
      -- The same hub with one learning path and its exercise point (tools/sheet-exercise-vault.mjs: the task float of
      -- TESTS/sheets/exercise-float.sheet.lua); everything else as `levels-hub`.
      ["exercise-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-exercise-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- The same hub with the learning paths of the competence map (tools/sheet-pathmap-vault.mjs): a finished root, two
      -- projects where one needs the other, a soft requirement, a circle and an unknown id. The engine must know
      -- `requires`.
      ["pathmap-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-pathmap-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- The same hub with the levels, the field of knowledge and the evidence of the learning views
      -- (tools/sheet-learn-vault.mjs): badges, rewards, competence catalogue, evidence. The engine must know
      -- `paths_levels`, `path_reward`, `competences` and `learn_evidence`.
      ["learn-views-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-learn-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- The same hub with a vault for the statistics (tools/sheet-stats-vault.mjs: more tags than get a stack of their own,
      -- plans in two projects, efforts and severities), for TESTS/sheets/stats-tiles.sheet.lua; everything else as
      -- `levels-hub`.
      ["stats-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-stats-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- The same hub with the pictures a person judges by eye (tools/sheet-images-vault.mjs: a task in folder form with a
      -- photo, a drawing, a missing picture, an icon and a cover; a learning path with a cover, a drawing at a point and two
      -- badges), for TESTS/sheets/images-looks.sheet.lua; everything else as `levels-hub`.
      ["images-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-images-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- The same hub with the reports and reference works of the tab Documents (tools/sheet-reports-vault.mjs: two
      -- areas, two months, a reference work, a data file), for TESTS/sheets/reports.sheet.lua. The engine must know
      -- `reports` and `report`.
      ["reports-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-reports-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          -- the rules-vault of the run: the engine gets it (engine_vars of the hub, by default RULES_VAULT)
          RULES_VAULT = "${temp}/rules-vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- The same hub with the paths of the views of the tab Lernpläne (tools/sheet-learn-steps-vault.mjs: next steps, one
      -- under {safety}, hours over the plan, notes and links), for TESTS/sheets/learn-steps.sheet.lua.
      ["learn-steps-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-learn-steps-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- The same hub with a running path and the rows of the series of the learning figures around the day of the run
      -- (tools/sheet-learn-figures-vault.mjs), for TESTS/sheets/learn-figures.sheet.lua.
      ["learn-figures-hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-learn-figures-vault.mjs", "${temp}" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      -- The hubs of the timing sheets (TESTS/sheets/perf-small.sheet.lua, perf-large.sheet.lua): a made-up vault of a
      -- size (tools/sheet-perf-vault.mjs: `small` 200 open and 600 done tasks in 6 areas, `large` 1500 and 4500 in 60, as
      -- a vault of some years), two small vaults beside it named in cfg/config.json; everything else as `levels-hub`.
      ["perf-hub-small"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-perf-vault.mjs", "${temp}", "small" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link" },
      },
      ["perf-hub-large"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "--example", "setup-hub", "--locked" },
        },
        prepare = { "node", "tools/sheet-perf-vault.mjs", "${temp}", "large" },
        run = { setup_hub },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          TASKS_DESKTOP_PICK_RESULT = "${temp}/picked",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
        -- With 6000 tasks the hub's link did not come within the 30 s testing.nvim waits by default (first run,
        -- 2026-11-28); the sheet waits up to 5 min.
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=", as = "link", timeout_ms = 300000 },
      },
      -- The release build of tasks-hub (a window program) started the way a link starts it (testing.nvim `start =
      -- "link"`: no standard handles, no console of a parent), against a config.json it cannot use in a folder of the
      -- run. The hub in the background ends at once on the config; the start sees that within about 2 s (appkit
      -- v0.62.0) and the program says so in a message box that names the cause from hub.log, its only window. Nothing
      -- outlives the sheet (the hub in the background ends at once on the config), and the person's settings and hub
      -- stay untouched (own folder, own port, no browser).
      ["link-start-error"] = {
        build = { "cargo", "build", "--release", "-p", "tasks-hub", "--locked" },
        prepare = {
          "python",
          "-c",
          "import pathlib, sys; p = pathlib.Path(sys.argv[1]); p.parent.mkdir(parents=True, exist_ok=True);"
            .. " p.write_text(sys.argv[2])",
          "${temp}/cfg/config.json",
          '{ "port": ',
        },
        run = { "target/release/tasks-hub.exe" },
        start = "link",
        window = "tasks-hub",
        window_ms = 15000,
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_DESKTOP_PORT = "47395",
          TASKS_DESKTOP_NO_LAUNCH = "1",
          TASKS_VAULT = "",
          NVIM_MACHINE_ROLE = "workstation",
        },
      },
      -- The release build started as by a double click, with a config folder of the run and an empty vault: the click
      -- puts the hub in the background and ends (no browser: NO_LAUNCH), and the first start would be in the page. No
      -- window anywhere, so the app has none for the driver. No shell, no login entry, an own port; `cleanup` stops the
      -- hub in the background, which is outside the tree of the start. For TESTS/sheets/link-start-clean.sheet.lua.
      ["link-start-clean"] = {
        build = { "cargo", "build", "--release", "-p", "tasks-hub", "--locked" },
        run = { "target/release/tasks-hub.exe" },
        start = "link",
        window = false,
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_DESKTOP_PORT = "47396",
          TASKS_DESKTOP_NO_LAUNCH = "1",
          TASKS_DESKTOP_NO_SHELL = "1",
          TASKS_DESKTOP_NO_LOGIN_SYNC = "1",
          APPKIT_FAMILY_DIR = "${temp}/family",
          TASKS_VAULT = "",
        },
        cleanup = {
          "python",
          "-c",
          "import os, subprocess, sys; os.environ['TASKS_DESKTOP_CONFIG_DIR'] = sys.argv[1];"
            .. " os.environ['APPKIT_FAMILY_DIR'] = sys.argv[2];"
            .. " sys.exit(subprocess.run([os.path.abspath('target/release/tasks-hub.exe'), 'stop']).returncode)",
          "${temp}/cfg",
          "${temp}/family",
        },
      },
      -- The shell (crates/tasks-app, docs/SHELL.md) as a webview sheet drives it: the debug build from target, the hub
      -- of a build beside it with a copy of the fixture vault (tools/sheet-levels-vault.mjs), everything both write in
      -- a folder of the run, the page's storage too (WEBVIEW2_USER_DATA_FOLDER). Its own port; the hub it starts ends a
      -- few seconds after the window (TASKS_DESKTOP_ALONE_SECS), so nothing of the run stays. The same entry is the one
      -- tasks-desktop/webview-sheet-tauri-fenster-des-hubs-startet-in-der needs.
      ["shell-window"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "-p", "tasks-app", "--locked" },
        },
        prepare = { "node", "tools/sheet-levels-vault.mjs", "${temp}" },
        run = { cargo_target .. "/debug/tasks-app" .. exe },
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_DESKTOP_PORT = "47396",
          TASKS_DESKTOP_ALONE_SECS = "5",
          TASKS_DESKTOP_NO_LAUNCH = "1",
          TASKS_DESKTOP_NO_LOGIN_SYNC = "1",
          WEBVIEW2_USER_DATA_FOLDER = "${temp}/webview",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
      },
      -- The same shell as a desktop sheet drives it (TESTS/sheets/learning-paths-a11y.sheet.lua), through what a screen
      -- reader gets: a vault with a button to the learning path (tools/sheet-uia-vault.mjs), its own port, and the page in
      -- English on a machine of any language, since the steps go by name.
      ["uia-window"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "tasks-hub", "-p", "tasks-app", "--locked" },
        },
        prepare = { "node", "tools/sheet-uia-vault.mjs", "${temp}" },
        run = { cargo_target .. "/debug/tasks-app" .. exe },
        window = "Tasks",
        window_ms = 60000,
        env = {
          TASKS_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TASKS_DESKTOP_PORT = "47397",
          TASKS_DESKTOP_ALONE_SECS = "5",
          TASKS_DESKTOP_NO_LAUNCH = "1",
          TASKS_DESKTOP_NO_LOGIN_SYNC = "1",
          WEBVIEW2_USER_DATA_FOLDER = "${temp}/webview",
          WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--lang=en-US",
          TASKS_VAULT = "${temp}/vault",
          TASKS_MARKER_DOCS = "",
          TASKS_EXTRA_AREAS = "",
          TASKS_LISTS_FILE = "${temp}/lists.json",
          TASKS_FRECENCY_FILE = "${temp}/frecency.json",
          TASKS_LINKS = "",
          TASKS_TRUST_VAULT_LINT = "",
          TASKS_DESKTOP_TAILNET = "",
          NVIM_CONFIG_DIR = "",
          TASKS_DESKTOP_NO_GH = "1",
          TASKS_DESKTOP_EDITOR_LOG = "${temp}/editor.log",
          APPKIT_FAMILY_DIR = "${temp}/family",
          AI_DESKTOP_CONFIG_DIR = "${temp}/ai-desktop",
        },
      },
    },
  },
}
