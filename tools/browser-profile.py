#!/usr/bin/env python3
"""The steps of the `browser` profile of .testing.lua that are no program of their own, and the sheets of the CI.

    python tools/browser-profile.py engine [--root DIR]
    python tools/browser-profile.py stage [--root DIR] NAME...
    python tools/browser-profile.py sheets [--root DIR]
    python tools/browser-profile.py run-sheets [--root DIR] [--testing SCRIPT]

`engine` puts tasks.nvim and lib.nvim at the commits of engine.lock into target/engine/ of the tree (a clone the first
time, a fetch and a detached checkout after), as the CI clones them into engine/ (ci.yml, job browser). The browser
tests take the engine from there (TASKS_ENGINE_DIR, LIB_NVIM_DIR of the step), never from the shared checkouts under
REPOS_DIR: those often hold local commits of another session, or lag behind the pin.

`stage` copies the programs NAME (paths below debug/, such as `tasks-hub.exe` or `examples/setup-hub.exe`) from
$CARGO_TARGET_DIR/debug to target/debug of the tree. A worktree builds into the target of the main checkout, while
ui/e2e/hub.ts starts target/debug/tasks-hub of the tree and the test sheets start target/debug/examples/setup-hub of
the tree (.testing.lua `sheets.apps`); without the copy they would run a stale program or none. Without
CARGO_TARGET_DIR cargo built into target/ of the tree already, and nothing is copied.

`sheets` prints the names of the sheets the job sheets of ci.yml runs, one a line: every sheet of TESTS/sheets of the
browser engine, without the live sheets (`-live`, they never run where CI is set) and without the timing sheets
(`perf-*`: numbers for a quiet machine, not a check of the page), and without the sheets of `CI_EXCLUDED` (each with
the open bug task that brings it back). `testing sheets run --all` has no way to leave a sheet out, so the job names
them (`--sheet <name>`); a new sheet is taken in by itself.

`run-sheets` runs those sheets with `--strict` (a skip is red): `testing sheets run --sheet <name>... --root <root>
--strict`, started as `nvim -n -i NONE --headless -u NONE -l SCRIPT`. SCRIPT is `--testing`, else
$TESTING_NVIM_DIR/scripts/testing.lua, else $REPOS_DIR/testing.nvim/scripts/testing.lua. The job sheets of ci.yml and
the step sheets of the profile browser-web of .testing.lua both start it, so both run the same sheets.
"""

import argparse
import os
import pathlib
import re
import shutil
import subprocess
import sys


def read_lock(text):
    """The `key = value` lines of engine.lock (comments with `#`)."""
    values = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip()
    for key in ("repo", "commit", "lib_repo", "lib_commit"):
        if not values.get(key):
            raise ValueError(f"engine.lock names no {key}")
    return values


def git(*args):
    subprocess.run(["git", *args], check=True)


def put(repo, commit, dest):
    """`dest` is a checkout of `repo` at `commit`, detached."""
    if not (dest / ".git").exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        git("clone", "--quiet", repo, str(dest))
    have = subprocess.run(["git", "-C", str(dest), "cat-file", "-e", commit + "^{commit}"], capture_output=True)
    if have.returncode != 0:
        git("-C", str(dest), "fetch", "--quiet", "origin")
    git("-C", str(dest), "checkout", "--quiet", "--detach", commit)
    print(f"{dest} at {commit}")


def engine(root):
    lock = read_lock((root / "engine.lock").read_text(encoding="utf-8"))
    base = root / "target" / "engine"
    put(lock["repo"], lock["commit"], base / "tasks.nvim")
    put(lock["lib_repo"], lock["lib_commit"], base / "lib.nvim")


def stage_pairs(root, built, names):
    """(source, destination) of every program to copy; none when cargo built into the tree."""
    if not built:
        return []
    pairs = []
    for name in names:
        src = pathlib.Path(built, "debug", name)
        dst = pathlib.Path(root, "target", "debug", name)
        if src.resolve() != dst.resolve():
            pairs.append((src, dst))
    return pairs


def stage(root, names):
    for src, dst in stage_pairs(root, os.environ.get("CARGO_TARGET_DIR"), names):
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        print(f"{src} -> {dst}")


ENGINE = re.compile(r'^\s*engine\s*=\s*"([a-z]+)"', re.MULTILINE)

# Sheets the job leaves out for a while: name -> (the open bug task of the tasks-vault that brings it back, why). Every
# entry names its task; tools/test_browser_profile.py fails on a name that is no sheet, and, where a tasks-vault is at
# hand, on a task that is missing or done (then the sheet comes back, or the entry gets a task that is still open).
CI_EXCLUDED = {
    "path-levels": (
        "tasks-desktop/blatt-path-levels-in-der-ci-rot-badge-als-bild-laedt-nicht",
        "step 26 waits in vain for the badge as a loaded <img> on the hosted runner (runs 49701491096, 49701491058)",
    ),
    "reports": (
        "tasks-desktop/blatt-reports-in-der-ci-rot-svg-aus-blob-laedt-nicht-schritt",
        "step 26 waits in vain for the SVG of a report file as a loaded <img> from blob: on the hosted runner (same runs)",
    ),
}


def ci_sheets(folder, excluded=CI_EXCLUDED):
    """The names of the sheets in `folder` the CI runs, sorted."""
    names = []
    for path in sorted(pathlib.Path(folder).glob("*.sheet.lua")):
        name = path.name[: -len(".sheet.lua")]
        if name.endswith("-live") or name.startswith("perf-") or name in excluded:
            continue
        engine = ENGINE.search(path.read_text(encoding="utf-8"))
        if engine and engine.group(1) == "browser":
            names.append(name)
    return names


def testing_script(given, environ):
    """The testing.lua to start: `given`, else below TESTING_NVIM_DIR, else below REPOS_DIR/testing.nvim."""
    if given:
        return given
    if environ.get("TESTING_NVIM_DIR"):
        return str(pathlib.Path(environ["TESTING_NVIM_DIR"], "scripts", "testing.lua"))
    if environ.get("REPOS_DIR"):
        return str(pathlib.Path(environ["REPOS_DIR"], "testing.nvim", "scripts", "testing.lua"))
    raise SystemExit("run-sheets: no testing.nvim (give --testing, or set TESTING_NVIM_DIR or REPOS_DIR)")


def sheets_argv(script, root, names):
    """The command that runs `names` strictly; no sheet to run is an error, not a green step."""
    if not names:
        raise SystemExit("run-sheets: no sheet to run")
    argv = ["nvim", "-n", "-i", "NONE", "--headless", "-u", "NONE", "-l", script, "sheets", "run"]
    for name in names:
        argv += ["--sheet", name]
    return argv + ["--root", str(root), "--strict"]


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["engine", "stage", "sheets", "run-sheets"])
    parser.add_argument("names", nargs="*")
    parser.add_argument("--root", default=".")
    parser.add_argument("--testing", help="testing.lua of testing.nvim (run-sheets)")
    args = parser.parse_args(argv)
    root = pathlib.Path(args.root).resolve()
    if args.command == "engine":
        engine(root)
    elif args.command == "run-sheets":
        argv = sheets_argv(testing_script(args.testing, os.environ), root, ci_sheets(root / "TESTS" / "sheets"))
        sys.stdout.flush()
        return subprocess.run(argv).returncode
    elif args.command == "sheets":
        # LF only, also on Windows: a CR would become part of the name in the shell of the job
        sys.stdout.buffer.write("".join(name + "\n" for name in ci_sheets(root / "TESTS" / "sheets")).encode())
    else:
        if not args.names:
            parser.error("stage needs the names of the programs")
        stage(root, args.names)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
