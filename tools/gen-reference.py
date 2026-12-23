#!/usr/bin/env python3
"""Freeze what the page "Look up" shows of the engine: `tasks --help` and two public documents of tasks.nvim.

The engine (tasks.nvim, pinned by `engine.lock`) has no list of its commands as data: its command list is the text of
`tasks --help`. The page takes that text apart at build time (never by hand), so a command the engine gains shows up
after the next run of this script, and a copy that fell behind the pin is red:

    python tools/gen-reference.py --engine <checkout at the pin>            write ui/src/reference/
    python tools/gen-reference.py --engine <checkout at the pin> --check    exit 1 when a file differs

`--engine` defaults to $TASKS_ENGINE_DIR; the checkout must be at the commit of `engine.lock` (else the script refuses:
a copy taken from another commit would claim a pin it does not have). `--lib` (default $LIB_NVIM_DIR) is lib.nvim for
the engine. Only public documents of the engine go in: `docs/COMMANDS.md` and `docs/WORKFLOWS.md`; never a file of a vault or of a private repository.
"""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "ui" / "src" / "reference"
# LEARNING-PATH-WORKFLOW.md is left out on purpose: it names worked examples in private vaults (2026-12-23)
DOCS = ["COMMANDS.md", "WORKFLOWS.md"]


def pinned_commit() -> str:
    for line in (ROOT / "engine.lock").read_text(encoding="utf-8").splitlines():
        m = re.match(r"^commit\s*=\s*([0-9a-f]{40})\s*$", line)
        if m:
            return m.group(1)
    raise SystemExit("engine.lock names no `commit`")


def lf(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


def build(engine: Path, lib: Path | None) -> dict[str, str]:
    head = subprocess.run(
        ["git", "-C", str(engine), "rev-parse", "HEAD"], capture_output=True, text=True, check=True
    ).stdout.strip()
    pin = pinned_commit()
    if head != pin:
        raise SystemExit(f"{engine} is at {head[:12]}, engine.lock pins {pin[:12]}: check out the pin first")
    env = dict(os.environ)
    if lib is not None:
        env["LIB_NVIM_DIR"] = str(lib)
    env.pop("TASKS_VAULT", None)
    done = subprocess.run(
        ["nvim", "-n", "-i", "NONE", "--headless", "-u", "NONE", "-l", str(engine / "scripts" / "tasks.lua"), "--help"],
        capture_output=True,
        env=env,
        timeout=120,
    )
    if done.returncode != 0:
        raise SystemExit(f"`tasks --help` failed ({done.returncode}): {done.stderr.decode('utf-8', 'replace')}")
    files = {"commands.txt": lf(done.stdout.decode("utf-8")), "engine-commit.txt": pin + "\n"}
    for name in DOCS:
        files[f"docs/{name}"] = lf((engine / "docs" / name).read_text(encoding="utf-8"))
    return files


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--engine", default=os.environ.get("TASKS_ENGINE_DIR"))
    ap.add_argument("--lib", default=os.environ.get("LIB_NVIM_DIR"))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    if not args.engine:
        raise SystemExit("--engine <checkout of tasks.nvim at the pin> (or TASKS_ENGINE_DIR)")
    files = build(Path(args.engine), Path(args.lib) if args.lib else None)
    stale = []
    for name, text in files.items():
        path = OUT / name
        have = lf(path.read_text(encoding="utf-8")) if path.exists() else None
        if have != text:
            stale.append(name)
            if not args.check:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(text.encode("utf-8"))
    extra = [p.name for p in (OUT / "docs").glob("*.md") if f"docs/{p.name}" not in files] if (OUT / "docs").exists() else []
    if args.check:
        if stale or extra:
            print(f"ui/src/reference is behind the engine pin: {', '.join(stale + extra)}", file=sys.stderr)
            print("run: python tools/gen-reference.py --engine <checkout at the pin>", file=sys.stderr)
            return 1
        print("ui/src/reference matches the engine pin")
        return 0
    print(f"wrote {len(stale)} file(s): {', '.join(stale) or 'nothing changed'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
