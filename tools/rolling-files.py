#!/usr/bin/env python3
"""Check the files of a rolling build, and say on its page when it has no macOS file of its own.

Whether the Mac is part of the build decides the job `wait` of rolling.yml (appkit release-kit/wait-legs): green Windows
and Linux legs are its condition, a macOS job that ran and is not green makes it red, and a Mac that GitHub has no
runner for in time is left out. publish then keeps the macOS file of the earlier build (`keep`) and the page names its
commit. A release (release.yml) does not use this: it always needs all three.

    python tools/rolling-files.py --dist dist --macos true|false --notes .github/rolling-notes.md --notes-out out.md

`expect=<number of files>` and `keep=<file or nothing>` go to stdout, for $GITHUB_OUTPUT; the words of the page go to
--notes-out.

Exit 0: publish these. Exit 1: publish nothing (the reasons are listed). Exit 2: the input cannot be read.
"""

import argparse
import pathlib
import sys

FILES = {
    "windows": "tasks-hub-windows-x86_64.exe",
    "linux": "tasks-hub-x86_64-unknown-linux-gnu.tar.gz",
    "macos": "tasks-hub-aarch64-apple-darwin.tar.gz",
}
# The window program, built by the Windows leg beside the hub and as required as it.
SHELL = "tasks-app-windows-x86_64.exe"

NO_MAC = """> **This build has no macOS file of its own.** GitHub had no Mac for it in time. The macOS archive on this page,
> where there is one, is that of an earlier build: the line at the end names its commit, and `install.sh` installs that
> one. Without such a file it stops on a Mac without installing anything. A later build brings the file again.

"""


def decide(present, macos):
    """The reasons not to publish these names of dist, with or without the macOS leg."""
    reasons = [f"unexpected file {name}" for name in sorted(set(present) - set(FILES.values()) - {SHELL})]
    if SHELL not in present:
        reasons.append(f"{SHELL} is missing")
    for leg, name in FILES.items():
        if leg == "macos" and not macos:
            if name in present:
                reasons.append(f"{name} is there, but the Mac is not part of this build")
        elif name not in present:
            reasons.append(f"{name} is missing")
    return reasons


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dist", required=True, type=pathlib.Path)
    parser.add_argument("--macos", required=True, choices=("true", "false"))
    parser.add_argument("--notes", required=True, type=pathlib.Path)
    parser.add_argument("--notes-out", required=True, type=pathlib.Path)
    args = parser.parse_args()
    try:
        present = [entry.name for entry in args.dist.iterdir()]
        notes = args.notes.read_text(encoding="utf-8")
    except (OSError, ValueError) as error:
        print(f"rolling-files: cannot read the input: {type(error).__name__}: {error}", file=sys.stderr)
        return 2
    macos = args.macos == "true"
    reasons = decide(present, macos)
    if reasons:
        for reason in reasons:
            print(f"::error::rolling-files: {reason}", file=sys.stderr)
        return 1
    if not macos:
        print("::warning::rolling-files: GitHub had no Mac for this build, it keeps the macOS file of the earlier one", file=sys.stderr)
    args.notes_out.write_text(notes if macos else NO_MAC + notes, encoding="utf-8", newline="")
    sys.stdout.reconfigure(newline="\n")  # Windows: no carriage return in $GITHUB_OUTPUT
    print(f"expect={len(present)}")
    print(f"keep={'' if macos else FILES['macos']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
