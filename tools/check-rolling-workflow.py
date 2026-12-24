#!/usr/bin/env python3
"""Fail when the rolling build loses one of the guards of its Linux and macOS legs.

The rolling build (.github/workflows/rolling.yml) builds Windows on the self-hosted runner and
Linux and macOS on hosted runners; all three legs are required (macOS since 2026-11-30, after 31 green
runs in a row). Three things went wrong or nearly so and are checked here as text, since a workflow
cannot be run locally:

  * publish must not run when a required leg failed, and never from a cancelled run:
    its `if` holds `!cancelled()` and `needs.build.result != 'failure'`, and no `always()`;
  * the artifacts are named by the commit (`needs.prepare.outputs.short`) on upload and download:
    a re-run whose prepare picks a newer commit must not publish an older leg's file;
  * every archive holds THIRD_PARTY_NOTICES.md of appkit-ui and publish passes `notices:` (see notices_problems);
  * an archive listing is never piped into `grep -q`: GNU tar dies of SIGPIPE when a line follows
    the match, and pipefail turns that into a red Linux leg (the first run failed so).

In both, publish waits for the legs (`needs`), joins its guards with `&&` only, requires the Windows and the Linux
file with `test -f` before it counts, and the Linux and the macOS leg are `experimental: false`. The rolling build
holds a fourth file, the shell of Windows (tasks-app-windows-x86_64.exe): required too, and started by no check.

The rolling build may go up without macOS when GitHub had no Mac for it. Whether that is so decides
tools/rolling-files.py alone: publish runs it on the jobs of this run when the macOS file is missing and takes the
number of files (`expect`) and the words of the page (`notes-file`) from it. A release has no such way: it requires
the macOS file with `test -f` too and expects exactly 3 files.

The release (.github/workflows/release.yml) builds the Unix legs in a job of its own, build-unix: its publish
holds `!cancelled()`, `needs.check.result == 'success'`, `needs.build.result == 'success'`,
`needs.smoke.result == 'success'` and `needs.build-unix.result != 'failure'` (no `always()`), and the grep -q rule holds
there too. The job smoke installs the Windows archive (scripts/test-install.ps1 with the version of the tag), and the
archive is packed by tools/pack-windows.sh, as in the CI; that script is held to the notices rule. A release builds
the commit of its tag, so its artifacts need no commit in their names. (While macOS was experimental, a draft cut
again over a red macOS build had to take the macOS file of the earlier cut off with `delete-asset`; a required
macOS leg stops the cut instead.)

    python tools/check-rolling-workflow.py [PATH ...]

Without a path both workflows are checked; a path whose name is release.yml gets the release rules.
Exit 0: all guards are there. Exit 1: the missing ones are listed. Exit 2: a file cannot be read.
"""

import os
import re
import sys


def job(text: str, name: str) -> str:
    """The lines of one job: from `  <name>:` up to the next job or the end."""
    match = re.search(rf"^  {re.escape(name)}:\n(.*?)(?=^  [A-Za-z0-9_-]+:\n|\Z)", text, re.M | re.S)
    return match.group(1) if match else ""


def publish_guard(publish: str, unix_job: str, also_success: tuple[str, ...] = ()) -> list[str]:
    """The `if` of publish: never from a cancelled run, never over a failed required leg; publish waits for them."""
    found = []
    cond = re.search(r"^    if: (.+)$", publish, re.M)
    cond = cond.group(1) if cond else ""
    if "!cancelled()" not in cond:
        found.append("publish: its if lacks !cancelled()")
    if f"needs.{unix_job}.result != 'failure'" not in cond:
        found.append(f"publish: its if lacks needs.{unix_job}.result != 'failure'")
    for name in also_success:
        if f"needs.{name}.result == 'success'" not in cond:
            found.append(f"publish: its if lacks needs.{name}.result == 'success'")
    if "always()" in cond:
        found.append("publish: its if uses always() (that includes a cancelled run)")
    if "||" in cond:
        found.append("publish: its if joins with || (every guard must hold)")
    needs = re.search(r"^    needs: \[(.*)\]$", publish, re.M)
    listed = [n.strip() for n in needs.group(1).split(",")] if needs else []
    for name in (unix_job, *also_success):
        if name not in listed:
            found.append(f"publish: it does not wait for {name} (needs)")
    return found


WINDOWS_LINUX = (("Windows", "windows"), ("Linux", "x86_64-unknown-linux-gnu"))
# A release: macOS is a required file too since it was green in 31 runs in a row (2026-11-30).
RELEASE_FILES = WINDOWS_LINUX + (("macOS", "aarch64-apple-darwin"),)


def required_files(publish: str, systems: tuple[tuple[str, str], ...] = WINDOWS_LINUX) -> list[str]:
    """The last guard: the file of every required system must be there before publish counts."""
    tests = [line for line in publish.splitlines() if re.search(r"\btest -f\b", line)]
    found = []
    for system, word in systems:
        if not any(word in line for line in tests):
            found.append(f"publish: no test -f requires the {system} file")
    return found


def leg_required(build: str, job_name: str, leg: str) -> list[str]:
    """The leg is no experimental one."""
    # One indentation, then a non-blank that is no `-` (the next leg): unambiguous, so a miss stays linear.
    if re.search(rf"- name: {re.escape(leg)}\n(?:[ \t]+[^\s-][^\n]*\n)*?[ \t]+experimental: false\b", build):
        return []
    return [f"{job_name}: the {leg} leg is not experimental: false"]


def linux_required(build: str, job_name: str) -> list[str]:
    """The Linux leg is no experimental one."""
    return leg_required(build, job_name, "linux")


def piped_listings(text: str) -> list[str]:
    return [f"line {number}: an archive listing is piped into grep -q"
            for number, line in enumerate(text.splitlines(), 1)
            if re.search(r"tar\s+-t\S*.*\|\s*grep\s+-\S*q", line)]


NOTICES = "ui/node_modules/appkit-ui/THIRD_PARTY_NOTICES.md"
# publish runs on a checkout without ui/node_modules: the file is the one the Linux archive holds.
PUBLISHED = "notices/THIRD_PARTY_NOTICES.md"
TAR_LINUX = "tar -xzf dist/*x86_64-unknown-linux-gnu.tar.gz -C notices"


def notices_problems(text: str) -> list[str]:
    """Every archive holds THIRD_PARTY_NOTICES.md of appkit-ui, and publish names it (`notices:`, taken from the Linux archive).

    release-kit/publish (appkit v0.114.0) opens each .tar.gz and .zip and stops when the file is missing; this
    catches it before a run: each `cp ... LICENSE stage/` is followed by the copy of the notices into stage/.
    """
    found = license_problems(text)
    publish = job(text, "publish")
    if not re.search(rf"^\s+notices: {re.escape(PUBLISHED)}\s*$", publish, re.M):
        found.append(f"publish: no `notices: {PUBLISHED}`")
    if TAR_LINUX not in publish:
        found.append(f"publish: nothing unpacks the Linux archive into notices/ (`{TAR_LINUX}`)")
    return found


def license_problems(text: str) -> list[str]:
    """Each copy of LICENSE into stage/ is followed by the copy of the notices."""
    found = []
    lines = text.splitlines()
    for number, line in enumerate(lines, 1):
        if re.search(r"^\s*(?:\S.*\s)?cp\b.*\bLICENSE\b.*\bstage/", line):
            following = next((x for x in lines[number:] if x.strip() and not x.strip().startswith("#")), "")
            if not re.search(rf"\bcp\s+\"?{re.escape(NOTICES)}\"?\s+stage/", following):
                found.append(f"line {number}: LICENSE goes into stage/ without {NOTICES} on the next line")
    return found


def smoke_problems(text: str) -> list[str]:
    """The Windows archive is packed as in the CI and installed before publish."""
    found = []
    if not re.search(r"\btools/pack-windows\.sh\s", job(text, "build")):
        found.append("build: the Windows archive is not packed by tools/pack-windows.sh (the CI tries that one)")
    smoke = job(text, "smoke")
    if not re.search(r"^[^#\n]*\bscripts/test-install\.ps1\s.*-Version\s", smoke, re.M):
        found.append("smoke: nothing installs the archive (scripts/test-install.ps1 ... -Version ...)")
    if "continue-on-error" in smoke:
        found.append("smoke: continue-on-error hides a broken installer from publish")
    return found


def release_problems(text: str) -> list[str]:
    publish = job(text, "publish")
    if not publish:
        return ["no publish job"]
    found = publish_guard(publish, "build-unix", ("check", "build", "smoke")) + smoke_problems(text)
    build_unix = job(text, "build-unix")
    if not build_unix:
        found.append("no build-unix job")
    else:
        found += all_legs_required(build_unix, "build-unix", publish)
    return found + piped_listings(text) + notices_problems(text)


def all_legs_required(build: str, job_name: str, publish: str) -> list[str]:
    """Linux and macOS are no experimental legs, publish requires all three files and expects exactly 3."""
    found = leg_required(build, job_name, "linux") + leg_required(build, job_name, "macos")
    found += required_files(publish, RELEASE_FILES)
    if not re.search(r"^\s+expect: 3\s*$", publish, re.M):
        found.append("publish: expect is not fixed at 3 (Windows, Linux and macOS are all required)")
    return found


def files_decided(publish: str) -> list[str]:
    """publish asks tools/rolling-files.py when the macOS file is missing, and does what it answers."""
    wanted = (
        (r"^\s+test -s dist/tasks-app-windows-x86_64\.exe$", "publish: no test -s requires the shell of Windows"),
        (r"^        id: files$", "publish: no step has the id files"),
        (r"^\s+if \[ -f dist/tasks-hub-aarch64-apple-darwin\.tar\.gz \]; then\n\s+echo \"expect=4\" >> \"\$GITHUB_OUTPUT\"$",
         "publish: 4 files are not expected when the macOS file is there"),
        (r"^\s+gh api \"repos/\$GITHUB_REPOSITORY/actions/runs/\$GITHUB_RUN_ID/jobs\?per_page=100\" > jobs\.json$",
         "publish: it does not ask for the jobs of this run"),
        (r"^\s+python tools/rolling-files\.py --dist dist --notes \.github/rolling-notes\.md --notes-out rolling-notes\.md"
         r" \\\n\s+< jobs\.json >> \"\$GITHUB_OUTPUT\"$",
         "publish: tools/rolling-files.py does not decide whether it goes up without macOS"),
        (r"^\s+expect: \$\{\{ steps\.files\.outputs\.expect \}\}$",
         "publish: expect is not the number of the step files"),
        (r"^\s+notes-file: rolling-notes\.md$", "publish: the page does not get the words of the step files"),
    )
    return [problem for pattern, problem in wanted if not re.search(pattern, publish, re.M)]


def shell_problems(build: str) -> list[str]:
    """The shell is built before the hub, and the hub gets its SHA-256: a hub without it installs no shell."""
    shell = build.find("cargo build --release --locked -p tasks-app")
    hub = build.find("cargo build --release --locked -p tasks-hub")
    given = build.find('echo "TASKS_DESKTOP_SHELL_SHA256=')
    if shell < 0 or hub < 0 or given < 0:
        return ["build: the shell, the hub or TASKS_DESKTOP_SHELL_SHA256 for the hub is missing"]
    if not shell < given < hub:
        return ["build: the hub is built before it can know the SHA-256 of the shell"]
    return []


def problems(text: str) -> list[str]:
    publish = job(text, "publish")
    if not publish:
        return ["no publish job"]
    found = publish_guard(publish, "build")
    build = job(text, "build")
    found += leg_required(build, "build", "linux") + leg_required(build, "build", "macos")
    found += required_files(publish) + files_decided(publish)
    found += shell_problems(build)
    upload = re.search(r"^\s+name: (rolling-.*)$", build, re.M)
    if not upload or "needs.prepare.outputs.short" not in upload.group(1):
        found.append("build: the artifact name is not bound to needs.prepare.outputs.short")
    download = re.search(r"^\s+pattern: (rolling-.*)$", publish, re.M)
    if not download or "needs.prepare.outputs.short" not in download.group(1):
        found.append("publish: the artifact pattern is not bound to needs.prepare.outputs.short")
    return found + piped_listings(text) + notices_problems(text)


def main() -> int:
    paths = sys.argv[1:] or [".github/workflows/rolling.yml", ".github/workflows/release.yml"]
    failed = unreadable = False
    for path in paths:
        try:
            with open(path, encoding="utf-8") as handle:
                text = handle.read()
        except OSError as error:
            print(f"check-rolling-workflow: cannot read {path}: {error}", file=sys.stderr)
            unreadable = True
            continue
        check = release_problems if os.path.basename(path) == "release.yml" else problems
        for problem in check(text):
            print(f"{path}: {problem}")
            failed = True
    return 2 if unreadable else 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
