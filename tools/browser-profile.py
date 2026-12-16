#!/usr/bin/env python3
"""The two steps of the `browser` profile of .testing.lua that are no program of their own.

    python tools/browser-profile.py engine [--root DIR]
    python tools/browser-profile.py stage [--root DIR] NAME...

`engine` puts tasks.nvim and lib.nvim at the commits of engine.lock into target/engine/ of the tree (a clone the first
time, a fetch and a detached checkout after), as the CI clones them into engine/ (ci.yml, job browser). The browser
tests take the engine from there (TASKS_ENGINE_DIR, LIB_NVIM_DIR of the step), never from the shared checkouts under
REPOS_DIR: those often hold local commits of another session, or lag behind the pin.

`stage` copies the programs NAME (paths below debug/, such as `tasks-hub.exe` or `examples/setup-hub.exe`) from
$CARGO_TARGET_DIR/debug to target/debug of the tree. A worktree builds into the target of the main checkout, while
ui/e2e/hub.ts starts target/debug/tasks-hub of the tree and the test sheets start target/debug/examples/setup-hub of
the tree (.testing.lua `sheets.apps`); without the copy they would run a stale program or none. Without
CARGO_TARGET_DIR cargo built into target/ of the tree already, and nothing is copied.
"""

import argparse
import os
import pathlib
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


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["engine", "stage"])
    parser.add_argument("names", nargs="*")
    parser.add_argument("--root", default=".")
    args = parser.parse_args(argv)
    root = pathlib.Path(args.root).resolve()
    if args.command == "engine":
        engine(root)
    else:
        if not args.names:
            parser.error("stage needs the names of the programs")
        stage(root, args.names)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
