-- luacheck: ignore 122
-- Holds the `ci` section of .testing.lua to both systems: the pnpm steps start `pnpm.cmd` where the path separator is a
-- backslash (Windows: pnpm itself is a shell script libuv cannot spawn) and `pnpm` elsewhere (a quick run in WSL2).
-- Every app of the sheets whose build runs cargo starts the program of that build (below CARGO_TARGET_DIR, else
-- target).
-- Run: nvim -n -i NONE --headless -u NONE -l tools/check-testing-lua.lua  (exit 1 on a finding)

local PNPM_STEPS =
  { "ui-install", "ui-check", "ui-test", "ui-build", "e2e", "web-test", "web-build", "web-e2e" }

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

--- Load .testing.lua as if CARGO_TARGET_DIR were `value` (nil: not set).
---@param value string?
local function load_with_target(value)
  local getenv = os.getenv
  rawset(os, "getenv", function(name)
    if name == "CARGO_TARGET_DIR" then
      return value
    end
    return getenv(name)
  end)
  local ok, config = pcall(dofile, ".testing.lua")
  rawset(os, "getenv", getenv)
  assert(ok, config)
  return config
end

-- An app whose build runs cargo starts the program that build made, never a copy below target/debug of the tree
-- (it ran a stale setup-hub in a worktree, where cargo builds into the target of the main checkout).
for _, case in ipairs({
  { value = "X:/built", want = "X:/built/debug/" },
  { value = nil, want = "target/debug/" },
  { value = "", want = "target/debug/" },
}) do
  local apps = load_with_target(case.value).sheets.apps
  for name, app in pairs(apps) do
    local cargo = false
    for _, cmd in ipairs(app.build or {}) do
      cargo = cargo or cmd[1] == "cargo"
    end
    local run = app.run and app.run[1] or ""
    if cargo and run:sub(1, #case.want) ~= case.want then
      failures = failures + 1
      io.stderr:write(
        ("CARGO_TARGET_DIR=%s: app %s runs %s, expected it below %s\n"):format(
          tostring(case.value),
          name,
          run,
          case.want
        )
      )
    end
  end
end

if failures > 0 then
  os.exit(1)
end
print("check-testing-lua: ok")
