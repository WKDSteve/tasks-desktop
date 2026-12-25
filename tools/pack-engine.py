#!/usr/bin/env python3
"""Pack what the engine needs into one file for the program: Neovim, cut down, tasks.nvim, lib.nvim and the part of testing.nvim that lists the machines.

    python tools/pack-engine.py --out dist/engine-bundle.bin [--cache target/engine-bundle] [--target windows|linux|macos]
    python tools/pack-engine.py --unpack-full target/nvim-full [--target ...]    (the whole Neovim of the lock, for the smoke test)

Neovim comes from tools/nvim.lock (the build of the system the bundle is for, `--target`, the system running the script
unless said), checked by its SHA256; of it only the program and `share/nvim/runtime/lua` are kept, in the
layout of the release, so that Neovim finds its runtime by where it stands. tasks.nvim, lib.nvim and testing.nvim come from
the commits of engine.lock; of testing.nvim only TESTING_FILES. `cargo build` with TASKS_HUB_ENGINE_BUNDLE=<the file> embeds it (crates/tasks-hub/src/bundle.rs).

The format is the one bundle.rs reads: gzip around a magic line and, per file, the length of its path (4 bytes), the path,
the length of its content (8 bytes, little endian), the content.
"""

import argparse
import gzip
import hashlib
import io
import os
import platform
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAGIC = b"tasks-engine-bundle-1\n"
# What Neovim may take unpacked, its program and its runtime: more is a mistake in the cutting. The program of Linux and
# macOS is one static file (13 MB of v0.12.6 on Linux), Windows has it in two files and the 10 MB it was cut to.
MB = 1024 * 1024
# Per system: the key prefix of its build in tools/nvim.lock, and of `bin/` the program and the one library it cannot start
# without (the clipboard and hex tools are for editing). The program of Windows is nvim.exe, of the others nvim.
TARGETS = {
    "windows": {"prefix": "", "bin": {"nvim.exe", "lua51.dll"}, "program": "nvim/bin/nvim.exe", "budget": 10 * MB},
    "linux": {"prefix": "linux_x86_64_", "bin": {"nvim"}, "program": "nvim/bin/nvim", "budget": 16 * MB},
    "macos": {"prefix": "macos_arm64_", "bin": {"nvim"}, "program": "nvim/bin/nvim", "budget": 16 * MB},
}
# Annotations for the language server, never loaded.
NVIM_NOT_NEEDED = "share/nvim/runtime/lua/vim/_meta/"
# What `testing machines` and `testing call hello` need of testing.nvim (it has 6 MB of Lua, this is less than one): what they
# load, and what those modules name for rare cases. tools/test-engine-bundle.py runs the commands on the whole checkout and
# fails when they load a module that is not here; a file that is gone fails the packing.
TESTING_FILES = [
    "LICENSE",
    "scripts/testing.lua",
    "lua/testing/args.lua",
    "lua/testing/child/env.lua",
    "lua/testing/ci/baseline.lua",
    "lua/testing/ci/commit.lua",
    "lua/testing/ci/snapshot.lua",
    "lua/testing/cli.lua",
    "lua/testing/deps.lua",
    "lua/testing/export/auto.lua",
    "lua/testing/export/call.lua",
    "lua/testing/export/findings.lua",
    "lua/testing/export/init.lua",
    "lua/testing/go_start.lua",
    "lua/testing/machine.lua",
    "lua/testing/machines.lua",
    "lua/testing/machines_history.lua",
    "lua/testing/metrics.lua",
    "lua/testing/metrics_days.lua",
    "lua/testing/module_path.lua",
    "lua/testing/paths.lua",
    "lua/testing/platform.lua",
    "lua/testing/priority.lua",
    "lua/testing/proc_start.lua",
    "lua/testing/queue.lua",
    "lua/testing/report/util.lua",
    "lua/testing/run/fast.lua",
    "lua/testing/run/project.lua",
    "lua/testing/statelock.lua",
    "lua/testing/trust.lua",
]
TIMEOUT_S = 120
# The waits before each new try of a download that failed in passing (a 504 of GitHub broke the rolling run 42469307447).
RETRY_WAITS_S = (5, 15, 45)


def passing(error):
    """A failure that may be gone on the next try: the server was busy or the line broke, not a wrong address."""
    if isinstance(error, urllib.error.HTTPError):
        return error.code == 429 or error.code >= 500
    return isinstance(error, (urllib.error.URLError, TimeoutError, ConnectionError))


def fetch(url, open_url=urllib.request.urlopen, sleep=time.sleep, waits=RETRY_WAITS_S):
    """The body at `url`; a failure in passing is tried again after each wait, any other ends at once."""
    request = urllib.request.Request(url, headers={"User-Agent": "tasks-desktop-pack-engine"})
    for attempt in range(len(waits) + 1):
        try:
            with open_url(request, timeout=TIMEOUT_S) as response:
                return response.read()
        except Exception as error:  # noqa: BLE001 - sorted by `passing`, everything else is raised again
            if attempt == len(waits) or not passing(error):
                raise
            print(f"pack-engine: {url}: {error}; trying again in {waits[attempt]} s", file=sys.stderr)
            sleep(waits[attempt])
    raise AssertionError("unreachable")


def read_pins(path):
    pins = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        match = re.match(r"^(\w+)\s*=\s*(\S+)\s*$", line)
        if match:
            pins[match.group(1)] = match.group(2)
    return pins


def sha256_of(data):
    return hashlib.sha256(data).hexdigest()


def host_target():
    return {"Windows": "windows", "Linux": "linux", "Darwin": "macos"}.get(platform.system(), "windows")


def pins_for(pins, target):
    """version, url and sha256 of the build of Neovim for `target`; a system without a build in the lock is an error."""
    prefix = TARGETS[target]["prefix"]
    try:
        return {"version": pins["version"], "url": pins[f"{prefix}url"], "sha256": pins[f"{prefix}sha256"]}
    except KeyError as missing:
        raise SystemExit(f"pack-engine: tools/nvim.lock has no {missing} for {target}") from None


def nvim_zip(pins, cache):
    """The archive of the release (zip or tar.gz), from the cache or the network; never one with another sum."""
    suffix = ".zip" if pins["url"].endswith(".zip") else ".tar.gz"
    cached = cache / f"nvim-{pins['version']}-{pins['sha256'][:16]}{suffix}"
    if cached.is_file():
        data = cached.read_bytes()
    else:
        data = fetch(pins["url"])
    got = sha256_of(data)
    if got != pins["sha256"]:
        raise SystemExit(f"pack-engine: {pins['url']} has the sum {got}, tools/nvim.lock says {pins['sha256']}")
    cache.mkdir(parents=True, exist_ok=True)
    cached.write_bytes(data)
    return data


def archive_members(data):
    """(name, reader) of every regular file of a zip or tar.gz of Neovim; links and folders are left out."""
    if data[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for name in archive.namelist():
                if not name.endswith("/"):
                    yield name, lambda name=name: archive.read(name)
    else:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
            for member in archive:
                if member.isfile():
                    yield member.name, lambda member=member: archive.extractfile(member).read()


def nvim_files(data, target="windows"):
    """`nvim/...` of the files that stay, and the text of the licence."""
    files = {}
    licence = ""
    bin_keep = TARGETS[target]["bin"]
    for name, read in archive_members(data):
        # The top folder of the archive is nvim-win64/, nvim-linux-x86_64/ or nvim-macos-arm64/.
        rest = name.split("/", 1)[1] if "/" in name else name
        in_bin = rest.startswith("bin/") and rest[len("bin/") :] in bin_keep
        in_lua = rest.startswith("share/nvim/runtime/lua/") and not rest.startswith(NVIM_NOT_NEEDED)
        if rest.upper().startswith("LICENSE") or rest.upper().startswith("SHARE/NVIM/RUNTIME/LICENSE"):
            licence = read().decode("utf-8", "replace")
        if in_bin or in_lua:
            files[f"nvim/{rest}"] = read()
    program = TARGETS[target]["program"]
    if program not in files:
        raise SystemExit(f"pack-engine: no {program[len('nvim/'):]} in the archive of Neovim")
    return files, licence


def unpack_full(data, into):
    """The whole archive below `into`, without its top folder: the full Neovim the smoke test compares the cut one with."""
    for name, read in archive_members(data):
        rest = name.split("/", 1)[1] if "/" in name else name
        if Path(rest).is_absolute() or ".." in Path(rest).parts:
            raise SystemExit(f"pack-engine: {name} leads out of the folder")
        target = into / rest
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(read())
        if rest.startswith("bin/"):
            target.chmod(0o755)


def checkout_files(repo, commit, prefix, parts):
    """The files of `parts` of `repo` at `commit`, by `git archive` so that nothing untracked comes along."""
    with tempfile.TemporaryDirectory() as tmp:
        def git(*args):
            run = subprocess.run(["git", "-C", tmp, *args], capture_output=True, check=False)
            if run.returncode != 0:
                # A commit that is not there, or a file of TESTING_FILES that is gone: git names it.
                raise SystemExit(f"pack-engine: {repo} at {commit}: {run.stderr.decode('utf-8', 'replace').strip()}")
            return run

        git("init", "--quiet")
        git("fetch", "--quiet", "--depth=1", repo, commit)
        tar = git("archive", "--format=zip", "FETCH_HEAD", *parts).stdout
    files = {}
    with zipfile.ZipFile(io.BytesIO(tar)) as archive:
        for name in archive.namelist():
            if not name.endswith("/"):
                files[f"{prefix}/{name}"] = archive.read(name)
    return files


def pack(files):
    body = io.BytesIO()
    body.write(MAGIC)
    for path in sorted(files):
        data = files[path]
        encoded = path.encode("utf-8")
        body.write(struct.pack("<I", len(encoded)))
        body.write(encoded)
        body.write(struct.pack("<Q", len(data)))
        body.write(data)
    # mtime=0: the same input gives the same file.
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", compresslevel=9, mtime=0) as gz:
        gz.write(body.getvalue())
    return out.getvalue()


def collect(cache, target="windows"):
    nvim_pins = pins_for(read_pins(ROOT / "tools" / "nvim.lock"), target)
    engine_pins = read_pins(ROOT / "engine.lock")
    files, _ = nvim_files(nvim_zip(nvim_pins, cache), target)
    # The zip of the release holds no licence of Neovim itself: this is LICENSE.txt of its tag.
    licence = (ROOT / "tools" / "neovim-LICENSE.txt").read_text(encoding="utf-8")
    size = sum(len(v) for v in files.values())
    lua = sum(len(v) for k, v in files.items() if "/runtime/lua/" in k)
    budget = TARGETS[target]["budget"]
    if size > budget:
        raise SystemExit(f"pack-engine: Neovim is {size} bytes, its Lua {lua}: over the budget of {budget}")
    files.update(checkout_files(engine_pins["repo"], engine_pins["commit"], "tasks.nvim", ["lua", "scripts", "examples", "LICENSE"]))
    files.update(checkout_files(engine_pins["lib_repo"], engine_pins["lib_commit"], "lib.nvim", ["lua", "LICENSE"]))
    files.update(checkout_files(engine_pins["testing_repo"], engine_pins["testing_commit"], "testing.nvim", TESTING_FILES))
    notice = (
        f"This program carries Neovim {nvim_pins['version']} ({nvim_pins['url']}, sha256 {nvim_pins['sha256']}), cut down to\n"
        f"its program and its Lua runtime, tasks.nvim {engine_pins['commit']}, lib.nvim {engine_pins['lib_commit']}\n"
        f"and a part of testing.nvim {engine_pins['testing_commit']}.\n"
        "Neovim is under the Apache License 2.0, parts of it under the Vim license:\n\n"
        f"{licence}\n"
    )
    files["NOTICE"] = notice.encode("utf-8")
    return files, size, lua


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path)
    parser.add_argument("--unpack-full", type=Path, metavar="DIR", help="unpack the whole Neovim of the lock into DIR and stop")
    parser.add_argument("--cache", type=Path, default=ROOT / "target" / "engine-bundle")
    parser.add_argument("--target", choices=sorted(TARGETS), default=host_target(), help="the system the bundle is for")
    args = parser.parse_args()
    if args.unpack_full:
        pins = pins_for(read_pins(ROOT / "tools" / "nvim.lock"), args.target)
        unpack_full(nvim_zip(pins, args.cache), args.unpack_full)
        print(f"{args.unpack_full}: Neovim {pins['version']} for {args.target}")
        return 0
    if not args.out:
        parser.error("--out is required")
    files, size, lua = collect(args.cache, args.target)
    packed = pack(files)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_bytes(packed)
    print(f"{args.out}: {len(packed)} bytes, {len(files)} files; Neovim {size} bytes unpacked, its Lua {lua}")


if __name__ == "__main__":
    os.chdir(ROOT)
    sys.exit(main())
