"""Tests of scripts/build-install.sh, the Linux way to build tasks-hub and install it. pnpm, cargo and
the other tools are stand-ins that note how they were called, HOME and the checkout are folders of the test:
nothing is built, downloaded or installed.

    python -m unittest discover -s tools -p "test_*.py"
"""

import hashlib
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "scripts"
TOOLS = ("sh", "cat", "chmod", "cut", "dirname", "mkdir", "sed", "sha256sum", "touch")

# The cargo of the tests: it notes the call and "builds" the package as a program that notes its own calls.
CARGO = r"""
echo "cargo $* shell=${TASKS_DESKTOP_SHELL_SHA256:-none}" >> "$LOG"
for package; do :; done
[ "$package" != "${FAIL_PACKAGE:-}" ] || exit 7
out="${CARGO_TARGET_DIR:-target}/release"
mkdir -p "$out"
cat > "$out/$package" <<'PROGRAM'
#!/bin/sh
if [ "$1" = --version ]; then echo "tasks-hub 0.0.0 (build test)"; else echo "program $*" >> "$LOG"; fi
PROGRAM
chmod +x "$out/$package"
"""


@unittest.skipIf(os.name == "nt", "n/a: a script for Linux and macOS (Windows has the .ps1)")
class BuildInstall(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name).resolve()
        self.bin, self.home, self.root = self.tmp / "bin", self.tmp / "home", self.tmp / "checkout"
        for path in (self.bin, self.home, self.root / "scripts"):
            path.mkdir(parents=True)
        self.log = self.tmp / "log"
        # Only these programs exist for the script: a cargo or pnpm of the machine is never found.
        for name in TOOLS:
            found = shutil.which(name)
            self.assertIsNotNone(found, name)
            (self.bin / name).symlink_to(found)
        self.stub("id", "echo 1000")
        self.stub("uname", 'if [ "${1:-}" = -m ]; then echo x86_64; else echo Linux; fi')
        self.stub("cargo", CARGO)
        self.stub("pnpm", 'echo "pnpm $*" >> "$LOG"')
        self.stub("pkg-config", 'echo "pkg-config $*" >> "$LOG"')
        shutil.copy2(SCRIPTS / "build-install.sh", self.root / "scripts")
        self.ui = self.root / "crates" / "tasks-hub" / "src" / "ui.rs"
        self.ui.parent.mkdir(parents=True)
        self.ui.write_text("// ui", encoding="utf-8")
        os.utime(self.ui, (1, 1))

    def stub(self, name, body):
        path = self.bin / name
        path.unlink(missing_ok=True)
        path.write_text(f"#!/bin/sh\n{body}\n", encoding="utf-8")
        path.chmod(0o755)

    def run_script(self, name, *args, **env):
        base = {"PATH": str(self.bin), "HOME": str(self.home), "TMPDIR": str(self.tmp), "LOG": str(self.log)}
        return subprocess.run(
            [str(self.root / "scripts" / name), *args],
            cwd=self.tmp, env={**base, **env}, capture_output=True, text=True, timeout=120,
        )

    def calls(self):
        return self.log.read_text(encoding="utf-8").splitlines() if self.log.exists() else []

    def ok(self, done):
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def refused(self, done, text):
        self.assertNotEqual(done.returncode, 0, done.stdout)
        self.assertIn(text, done.stderr)

    def shell_sum(self):
        return hashlib.sha256((self.root / "target/release/tasks-app").read_bytes()).hexdigest()

    def test_the_steps_run_in_order_and_the_program_built_installs_itself(self):
        done = self.run_script("build-install.sh", "--", "--shortcut")
        self.ok(done)
        self.assertEqual(self.calls(), [
            "pkg-config --exists webkit2gtk-4.1",
            "pnpm --dir ui install --frozen-lockfile",
            "pnpm --dir ui build",
            "cargo build --release --locked -p tasks-app shell=none",
            f"cargo build --release --locked -p tasks-hub shell={self.shell_sum()}",
            "program install --shortcut",
        ])
        self.assertIn("installed tasks-hub 0.0.0 (build test)", done.stdout)

    def test_a_sum_of_the_environment_never_names_the_shell(self):
        self.ok(self.run_script("build-install.sh", "--build-only", "--no-shell", TASKS_DESKTOP_SHELL_SHA256="old"))
        self.assertEqual(self.calls()[-1], "cargo build --release --locked -p tasks-hub shell=none")
        self.assertFalse([c for c in self.calls() if "tasks-app" in c or "pkg-config" in c])

    def test_without_webkitgtk_it_stops_before_it_builds_and_names_the_way_out(self):
        self.stub("pkg-config", "exit 1")
        self.refused(self.run_script("build-install.sh"), "--no-shell")
        self.assertEqual(self.calls(), [])

    def test_macos_has_no_shell(self):
        self.stub("uname", "echo Darwin")
        self.ok(self.run_script("build-install.sh", "--build-only"))
        self.assertFalse([c for c in self.calls() if "tasks-app" in c])

    def test_build_only_builds_and_installs_nothing(self):
        done = self.run_script("build-install.sh", "--build-only")
        self.ok(done)
        self.assertIn("built tasks-hub 0.0.0 (build test)", done.stdout)
        self.assertFalse([c for c in self.calls() if c.startswith("program")])
        self.assertEqual(list(self.home.iterdir()), [])

    def test_the_interface_is_embedded_anew(self):
        self.ok(self.run_script("build-install.sh", "--build-only"))
        self.assertGreater(self.ui.stat().st_mtime, 1)

    def test_without_pnpm_the_pinned_one_of_the_ps1_runs_through_npx(self):
        (self.bin / "pnpm").unlink()
        self.stub("npx", 'echo "npx $*" >> "$LOG"')
        self.ok(self.run_script("build-install.sh", "--build-only"))
        called = [c for c in self.calls() if c.startswith("npx")]
        self.assertEqual(len(called), 2)
        version = called[0].split("pnpm@")[1].split()[0]
        self.assertEqual(called[0], f"npx --yes pnpm@{version} --dir ui install --frozen-lockfile")
        self.assertIn(f"$pnpmVersion = '{version}'", (SCRIPTS / "build-install.ps1").read_text(encoding="utf-8"))

    def test_a_step_that_fails_stops_the_run_and_is_named(self):
        done = self.run_script("build-install.sh", FAIL_PACKAGE="tasks-hub")
        self.refused(done, "cargo build --release --locked -p tasks-hub failed (exit code 7)")
        self.assertFalse([c for c in self.calls() if c.startswith("program")])

    def test_the_target_folder_of_cargo_is_followed(self):
        other = self.tmp / "other target"
        done = self.run_script("build-install.sh", "--build-only", CARGO_TARGET_DIR=str(other))
        self.ok(done)
        self.assertIn(f"({other}/release/tasks-hub)", done.stdout)

    def test_a_missing_tool_and_an_unknown_option_are_refused(self):
        self.refused(self.run_script("build-install.sh", "--build-onyl"), "unknown option: --build-onyl")
        (self.bin / "pnpm").unlink()
        self.refused(self.run_script("build-install.sh"), "neither pnpm nor npm")
        (self.bin / "cargo").unlink()
        self.refused(self.run_script("build-install.sh"), "cargo is not on PATH")
        self.assertFalse([c for c in self.calls() if c.startswith(("cargo", "pnpm"))])

    def test_root_may_build_but_not_install(self):
        self.stub("id", "echo 0")
        self.refused(self.run_script("build-install.sh"), "root")
        self.assertEqual(self.calls(), [])
        self.ok(self.run_script("build-install.sh", "--build-only"))


if __name__ == "__main__":
    unittest.main()
