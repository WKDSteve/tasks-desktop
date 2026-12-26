#!/usr/bin/env python3
"""The smoke test of the bundle: the cut-down Neovim answers like a full one.

    python tools/test-engine-bundle.py <the bundle> [--nvim nvim]

Unpacks the file of tools/pack-engine.py and runs `list`, `plan` and `next` of the engine on a small vault, once with the
Neovim of the bundle and once with a full one, and with no environment of the person's. The answers must be the same.

Then `testing machines` and `testing call hello`: the part of testing.nvim in the bundle, with the Neovim and the lib.nvim of
the bundle, against the whole testing.nvim of engine.lock (fetched) in the full Neovim. The whole one also says which of its
modules each command loaded: one that is not in the bundle fails the test, also when the answers are the same. So does a
module that a packed file names and that is not packed (see SHARED).
"""

import argparse
import datetime
import gzip
import importlib.util
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

MAGIC = b"tasks-engine-bundle-1\n"
ROOT = Path(__file__).resolve().parent.parent
# A machine of each kind and state: box1 answers and has a run, box2 does not answer. The program that would be ssh is
# FAKE_SSH, so nobody is asked (and the names lead nowhere, RFC 2606).
MACHINES = """return {
  { id = "pc", label = "This one", kind = "local", allow = { "x.nvim" } },
  { id = "sub", label = "WSL", kind = "wsl" },
  { id = "box1", label = "Box", kind = "ssh", host = "box.invalid", user = "tester", capabilities = { "linux" }, repos = "repos",
    allow = { "x.nvim" }, wake = { mac = "02:00:00:00:00:01", broadcast = { "192.0.2.255" } } },
  { id = "box2", label = "Gone", kind = "ssh", host = "gone.invalid", user = "tester", repos = "repos" },
}
"""
BROKEN = """return { { id = "pc", label = "This one", kind = "local" }, { id = "pc", kind = "local" }, { id = "?", kind = "moon" } }"""
# What box1 says to the question for its state and to the one for its history.
ANSWER = """load 0.50 4 8000000
lock busy
{"what":"ci-commit","repo":"x.nvim","sha":"0123456789abcdef","since":"2026-01-02T03:04:05Z"}
testing-history begin box
{"v":1,"kind":"ci-commit","repo":"x.nvim","verdict":"clean","host":"box","ts":"%s","duration_ms":12000}
testing-history end
"""
FAKE_SSH = {
    "ssh.cmd": '@echo off\r\necho %*| findstr /c:"gone.invalid" >nul && exit /b 255\r\ntype "%~dp0answer.txt"\r\nexit /b 0\r\n',
    "ssh.sh": '#!/bin/sh\ncat >/dev/null\ncase "$*" in *gone.invalid*) exit 255 ;; esac\ncat "$(dirname "$0")/answer.txt"\n',
}
# The command, the exit code it has to end with, and the list of machines.
TESTING = [
    (["machines", "--json"], 0, MACHINES),
    (["machines", "--json", "--no-probe"], 0, MACHINES),
    (["machines", "--json", "--timeout=5"], 0, MACHINES),
    (["machines"], 0, MACHINES),
    (["machines", "--json", "--history"], 0, MACHINES),
    (["machines", "--json", "--history", "--refresh"], 0, MACHINES),
    (["machines", "--history"], 0, MACHINES),
    (["machines", "runs", "--json", "--machine=box1"], 0, MACHINES),
    (["machines", "runs", "--repo=x.nvim"], 0, MACHINES),
    (["machines", "--json"], 0, BROKEN),
    (["machines", "--json"], 0, None),
    (["machines", "--nonsense"], 2, MACHINES),
    (["machines", "--help"], 0, MACHINES),
    (["call", "hello"], 0, MACHINES),
]
# These hold the other commands of testing.nvim too, and name modules only those need. Every other packed file may name
# only modules that are packed: also what a run of this test does not reach (a rare answer, an error) then has its file.
SHARED = {
    "testing/cli.lua",
    "testing/ci/commit.lua",
    "testing/export.lua",
    "testing/export/init.lua",
    "testing/export/auto.lua",
    "testing/export/call.lua",
    "testing/export/findings.lua",
    "testing/report/util.lua",
    "testing/run/project.lua",
    "testing/trust.lua",
}
# Says on the way out which modules of testing.nvim are loaded (os.exit runs no autocommand).
RECORDER = """
local real = os.exit
local function dump()
  local file = assert(io.open(os.getenv("LOADED_BY"), "w"))
  for name in pairs(package.loaded) do
    if name:match("^testing") then file:write(name, "\\n") end
  end
  file:close()
end
os.exit = function(...) dump() real(...) end
vim.api.nvim_create_autocmd("VimLeavePre", { callback = dump })
"""
# Points in time, and which commit answers (the bundle is no git checkout).
MOVING = {"generated", "generated_at", "checked", "at", "git", "since", "load"}
TASK = """---
title: {title}
status: open
kind: task
prio: {prio}
effort: S
created: 2026-01-01
---

The body of {title}.
"""


def unpack(bundle, into):
    data = gzip.decompress(bundle.read_bytes())
    if not data.startswith(MAGIC):
        raise SystemExit("not a bundle")
    at = len(MAGIC)
    while at < len(data):
        (size,) = struct.unpack_from("<I", data, at)
        at += 4
        path = data[at : at + size].decode("utf-8")
        at += size
        (size,) = struct.unpack_from("<Q", data, at)
        at += 8
        target = into / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data[at : at + size])
        at += size


def make_vault(vault):
    tasks = vault / "alpha.nvim" / "ROADMAP" / "tasks"
    tasks.mkdir(parents=True)
    for i, title in enumerate(["One", "Two", "Three"], start=1):
        (tasks / f"t{i}.md").write_text(TASK.format(title=title, prio=i), encoding="utf-8")


def answers(nvim, engine, lib, vault):
    env = {
        "PATH": os.environ.get("PATH", ""),
        "SystemRoot": os.environ.get("SystemRoot", ""),
        "TEMP": os.environ.get("TEMP", ""),
        "TMP": os.environ.get("TMP", ""),
        "LIB_NVIM_DIR": str(lib),
        # No home of the person's: nothing of a config or a state folder is read.
        "HOME": str(vault.parent / "home"),
    }
    got = {}
    for command in ["list", "plan", "next"]:
        run = subprocess.run(
            [str(nvim), "--headless", "-u", "NONE", "-i", "NONE", "-n", "-l", str(engine / "scripts" / "tasks.lua"), command, f"--vault={vault}"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
            timeout=120,
            check=False,
        )
        got[command] = (run.returncode, run.stdout, run.stderr)
    return got


def whole_testing(into):
    """The whole testing.nvim of engine.lock below `into`."""
    spec = importlib.util.spec_from_file_location("pack_engine", ROOT / "tools" / "pack-engine.py")
    pack_engine = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(pack_engine)
    pins = pack_engine.read_pins(ROOT / "engine.lock")
    for name, data in pack_engine.checkout_files(pins["testing_repo"], pins["testing_commit"], "testing.nvim", ["lua", "scripts"]).items():
        target = into / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    return into / "testing.nvim"


def system_path():
    """The folders of the system alone, for ssh and wsl: no Neovim of the machine is on it."""
    if os.name != "nt":
        return "/usr/bin:/bin"
    system = Path(os.environ["SystemRoot"]) / "System32"
    return f"{system};{system / 'OpenSSH'}"


def testing_run(nvim, engine, lib, home, arguments, record=None):
    env = {
        "PATH": system_path(),
        "SystemRoot": os.environ.get("SystemRoot", ""),
        "TEMP": str(home),
        "TMP": str(home),
        "TMPDIR": str(home),
        "HOME": str(home),
        "USERPROFILE": str(home),
        "XDG_STATE_HOME": str(home / "state"),
        "LIB_NVIM_DIR": str(lib),
        "TESTING_MACHINES_FILE": str(home / "machines.lua"),
        "TESTING_METRICS_FILE": str(home / "metrics.jsonl"),
        "TESTING_SSH": str(home / ("ssh.cmd" if os.name == "nt" else "ssh.sh")),
    }
    first = []
    if record:
        env["LOADED_BY"] = str(record)
        first = ["--cmd", f"luafile {(home / 'recorder.lua').as_posix()}"]
    run = subprocess.run(
        [str(nvim), "--headless", "-u", "NONE", "-i", "NONE", "-n", *first, "-l", str(engine / "scripts" / "testing.lua"), *arguments],
        capture_output=True,
        text=True,
        encoding="utf-8",
        env=env,
        cwd=home,
        timeout=120,
        check=False,
    )
    return run.returncode, run.stdout, run.stderr


def settled(text):
    """The answer without what moves from one run to the next; text that is no JSON stays as it is."""

    def walk(value):
        if isinstance(value, dict):
            # `engine.nvim` names the Neovim that answered: the bundle runs its own, the whole one that of the machine.
            if isinstance(value.get("engine"), dict):
                value = {**value, "engine": {k: v for k, v in value["engine"].items() if k != "nvim"}}
            return {k: walk(v) for k, v in value.items() if k not in MOVING}
        return [walk(v) for v in value] if isinstance(value, list) else value

    try:
        return walk(json.loads(text))
    except ValueError:
        return text


def not_packed(loaded, engine):
    """The modules of `loaded` that have no file below `engine`."""
    lua = engine / "lua"
    there = lambda name: (lua / f"{name}.lua").is_file() or (lua / name / "init.lua").is_file()
    return sorted(name for name in loaded if not there(name.replace(".", "/")))


def open_ends(engine, whole):
    """What the packed files of testing.nvim name and the bundle lacks, one line each; the SHARED ones are left out."""
    lua, there = engine / "lua", whole / "lua"
    module = lambda root, name: (root / f"{name}.lua").is_file() or (root / name / "init.lua").is_file()
    out = []
    for path in sorted(lua.rglob("*.lua")):
        file = path.relative_to(lua).as_posix()
        if file in SHARED:
            continue
        code = "\n".join(line for line in path.read_text(encoding="utf-8").splitlines() if not line.lstrip().startswith("--"))
        for name in sorted(set(re.findall(r"""["'](testing(?:\.\w+)+)["']""", code))):
            if module(there, name.replace(".", "/")) and not module(lua, name.replace(".", "/")):
                out.append(f"{file} names {name}: not in TESTING_FILES of tools/pack-engine.py")
    return out


def check_testing(bundle, whole, full, home):
    """What is wrong with the testing.nvim of the bundle, one line each."""
    engine, lib = bundle / "testing.nvim", bundle / "lib.nvim"
    home.mkdir()
    now = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=1)
    (home / "answer.txt").write_text(ANSWER % now.strftime("%Y-%m-%dT%H:%M:%SZ"), encoding="utf-8")
    for name, text in FAKE_SSH.items():
        (home / name).write_bytes(text.encode())
        (home / name).chmod(0o755)
    (home / "recorder.lua").write_text(RECORDER, encoding="utf-8")
    problems = open_ends(engine, whole)
    # A run to tell about: written by the whole one, `record` is not in the bundle.
    code, _, err = testing_run(full, whole, lib, home, ["record", "--verdict=green", "--duration=12", "--repo=x.nvim"])
    if code != 0:
        return problems + [f"testing record ended with {code}: {err[:400]}"]
    for arguments, code, machines in TESTING:
        name = "testing " + " ".join(arguments) + {MACHINES: "", BROKEN: " (a broken list)", None: " (no list)"}[machines]
        (home / "machines.lua").unlink(missing_ok=True)
        if machines:
            (home / "machines.lua").write_text(machines, encoding="utf-8")
        record = home / "loaded.txt"
        record.unlink(missing_ok=True)
        want = testing_run(full, whole, lib, home, arguments, record)
        got = testing_run(program_of(bundle), engine, lib, home, arguments)
        loaded = record.read_text(encoding="utf-8").split() if record.is_file() else []
        missing = not_packed(loaded, engine)
        if want[0] != code or not (want[1] + want[2]).strip() or "testing.cli" not in loaded:
            problems.append(f"{name}: the whole testing.nvim ended with {want[0]}: {want[2][:400]}")
        elif missing:
            problems.append(f"{name}: loads {', '.join(missing)}: not in TESTING_FILES of tools/pack-engine.py")
        elif (got[0], settled(got[1]), got[2]) != (want[0], settled(want[1]), want[2]):
            problems.append(f"{name}: not the answer of the whole one ({got[0]})\n--- bundle\n{got[1][:900]}{got[2][:400]}\n--- whole\n{want[1][:900]}")
        elif arguments == ["machines", "--json"] and machines == MACHINES and '"what":"ci-commit"' not in got[1]:
            problems.append(f"{name}: the machine that answers has no run: {got[1][:900]}")
        else:
            print(f"ok: {name} ({len(got[1])} bytes, {len(loaded)} modules)")
    return problems


def program_of(bundle):
    """The Neovim of an unpacked bundle: nvim.exe on Windows, else nvim; the bundle holds content, not modes (bundle.rs sets it)."""
    bin = bundle / "nvim" / "bin"
    program = bin / "nvim.exe" if (bin / "nvim.exe").is_file() else bin / "nvim"
    program.chmod(0o755)
    return program


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--nvim", default="nvim")
    args = parser.parse_args()
    full = shutil.which(args.nvim)
    if not full:
        raise SystemExit(f"no full Neovim ({args.nvim}) to compare with")
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        unpack(args.bundle, tmp / "b")
        make_vault(tmp / "vault")
        engine, lib = tmp / "b" / "tasks.nvim", tmp / "b" / "lib.nvim"
        cut = answers(program_of(tmp / "b"), engine, lib, tmp / "vault")
        whole = answers(full, engine, lib, tmp / "vault")
        problems = check_testing(tmp / "b", whole_testing(tmp), Path(full).resolve(), tmp / "testing-home")
    failed = bool(problems)
    for problem in problems:
        print(problem)
    for command, (code, out, err) in cut.items():
        if code != 0:
            print(f"{command}: the cut-down Neovim ended with {code}: {err[:400]}")
            failed = True
        elif (code, out) != whole[command][:2]:
            print(f"{command}: not the answer of a full Neovim\n--- cut down\n{out[:600]}\n--- full\n{whole[command][1][:600]}")
            failed = True
        else:
            print(f"ok: {command} ({len(out)} bytes)")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
