-- luacheck: ignore 122
-- Holds the `ci` section of .testing.lua to both systems: the pnpm steps start `pnpm.cmd` where the path separator is a
-- backslash (Windows: pnpm itself is a shell script libuv cannot spawn) and `pnpm` elsewhere (a quick run in WSL2).
-- Every app of the sheets whose build runs cargo starts the program of that build (below CARGO_TARGET_DIR, else
-- target).
-- Run: nvim -n -i NONE --headless -u NONE -l tools/check-testing-lua.lua  (exit 1 on a finding)

local PNPM_STEPS = {
  "ui-install",
  "ui-check",
  "ui-lint-css",
  "ui-test",
  "ui-build",
  "e2e-1",
  "e2e-2",
  "web-test",
  "web-build",
  "web-e2e",
}

--- Load .testing.lua as if the system had the path separator `sep` (package.config starts with it).
---@param sep string
local function load_for(sep)
  local saved = package.config
  package.config = sep .. saved:sub(2)
  local ok, config = pcall(dofile, ".testing.lua")
  package.config = saved
  assert(ok, config)
  return config
end

local failures = 0
for _, case in ipairs({
  { sep = "\\", pnpm = "pnpm.cmd", system = "Windows" },
  { sep = "/", pnpm = "pnpm", system = "Linux" },
}) do
  local steps = load_for(case.sep).ci.steps
  for _, name in ipairs(PNPM_STEPS) do
    local run = steps[name] and steps[name].run
    local got = run and run[1]
    if got ~= case.pnpm then
      failures = failures + 1
      io.stderr:write(
        ("%s: step %s starts %s, expected %s\n"):format(case.system, name, tostring(got), case.pnpm)
      )
    end
  end
end

--- Load .testing.lua as if CARGO_TARGET_DIR were `value` (nil: not set) on a system with the path separator `sep`.
---@param value string?
---@param sep string
local function load_with_target(value, sep)
  local getenv = os.getenv
  rawset(os, "getenv", function(name)
    if name == "CARGO_TARGET_DIR" then
      return value
    end
    return getenv(name)
  end)
  local ok, config = pcall(load_for, sep)
  rawset(os, "getenv", getenv)
  assert(ok, config)
  return config
end

--- The programs a `cargo build` makes below its target folder: `examples/<name>` for each `--example <name>`, else the
--- binary of each package (`-p <name>`).
---@param cmd string[]
---@return string[]
local function programs_of(cmd)
  local examples, packages = {}, {}
  for i, arg in ipairs(cmd) do
    if arg == "--example" and cmd[i + 1] then
      examples[#examples + 1] = "examples/" .. cmd[i + 1]
    elseif arg == "-p" and cmd[i + 1] then
      packages[#packages + 1] = cmd[i + 1]
    end
  end
  return #examples > 0 and examples or packages
end

-- An app whose build runs cargo starts a program that build made, never a copy below target/debug of the tree
-- (it ran a stale setup-hub in a worktree, where cargo builds into the target of the main checkout), and with the
-- name of the system (setup-hub.exe on Windows, setup-hub elsewhere).
for _, system in ipairs({ { sep = "\\", exe = ".exe" }, { sep = "/", exe = "" } }) do
  for _, case in ipairs({
    { value = "X:/built", want = "X:/built/debug/" },
    { value = nil, want = "target/debug/" },
    { value = "", want = "target/debug/" },
  }) do
    local apps = load_with_target(case.value, system.sep).sheets.apps
    for name, app in pairs(apps) do
      local cargo, wants = false, {}
      for _, cmd in ipairs(app.build or {}) do
        if cmd[1] == "cargo" then
          cargo = true
          for _, program in ipairs(programs_of(cmd)) do
            wants[#wants + 1] = case.want .. program .. system.exe
          end
        end
      end
      local run = app.run and app.run[1] or ""
      local made = false
      for _, w in ipairs(wants) do
        made = made or run == w
      end
      local want = table.concat(wants, " or ")
      if cargo and not made then
        failures = failures + 1
        io.stderr:write(
          ("CARGO_TARGET_DIR=%s, separator %s: app %s runs %s, expected %s\n"):format(
            tostring(case.value),
            system.sep,
            name,
            run,
            want
          )
        )
      end
    end
  end
end

-- The browser tests of the hub run in parts (E2E_SHARD, ui/e2e/shard.ts): together the steps that start `pnpm e2e` name
-- every part of one split exactly once, each with the engine of the run, and every part has a profile of its own. A
-- step without E2E_SHARD would run the whole suite, a missing part would leave tests out unseen.
do
  local ci = load_for("\\").ci
  local parts, total = {}, nil
  for name, step in pairs(ci.steps) do
    local run = step.run or {}
    if run[#run] == "e2e" then
      local env = step.env or {}
      local cur, n = tostring(env.E2E_SHARD):match("^(%d+)/(%d+)$")
      if not cur then
        failures = failures + 1
        io.stderr:write(("step %s runs pnpm e2e without E2E_SHARD i/n\n"):format(name))
      else
        cur, n = tonumber(cur), tonumber(n)
        total = total or n
        if n ~= total or parts[cur] then
          failures = failures + 1
          io.stderr:write(
            ("step %s: part %s of a split already named or of another split\n"):format(
              name,
              env.E2E_SHARD
            )
          )
        else
          parts[cur] = name
        end
      end
      if env.TASKS_DESKTOP_REQUIRE_ENGINE ~= "1" or not env.TASKS_ENGINE_DIR then
        failures = failures + 1
        io.stderr:write(("step %s runs pnpm e2e without the engine of the run\n"):format(name))
      end
    end
  end
  for i = 1, total or 0 do
    local step = parts[i]
    if not step then
      failures = failures + 1
      io.stderr:write(("part %d/%d of pnpm e2e runs in no step\n"):format(i, total))
    else
      local profile = ci.profiles["browser-" .. i]
      local has = false
      for _, s in ipairs(profile or {}) do
        has = has or s == step
      end
      if not has then
        failures = failures + 1
        io.stderr:write(("profile browser-%d does not run step %s\n"):format(i, step))
      end
    end
  end
  if total == nil then
    failures = failures + 1
    io.stderr:write("no step runs pnpm e2e\n")
  end
end

-- `ci commit` runs vitest with fewer workers than vite.config.ts (four): under load the pool lost workers.
do
  local step = load_for("\\").ci.steps["ui-test"]
  local workers = tonumber(step.env and step.env.TASKS_VITEST_WORKERS)
  if not workers or workers >= 4 then
    failures = failures + 1
    io.stderr:write("step ui-test does not set TASKS_VITEST_WORKERS below 4\n")
  end
end

if failures > 0 then
  os.exit(1)
end
print("check-testing-lua: ok")
