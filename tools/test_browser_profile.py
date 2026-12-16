import importlib.util
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("browser_profile", os.path.join(HERE, "browser-profile.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class ReadLock(unittest.TestCase):
    def test_the_engine_lock_of_the_repository_reads(self):
        with open(os.path.join(HERE, "..", "engine.lock"), encoding="utf-8") as handle:
            lock = mod.read_lock(handle.read())
        self.assertRegex(lock["commit"], r"^[0-9a-f]{40}$")
        self.assertRegex(lock["lib_commit"], r"^[0-9a-f]{40}$")
        self.assertTrue(lock["repo"].endswith("/tasks.nvim"))
        self.assertTrue(lock["lib_repo"].endswith("/lib.nvim"))

    def test_comments_and_spaces_are_left_out(self):
        text = "# a comment = not a value\nrepo   = r\ncommit = c\n\nlib_repo = l\nlib_commit = lc\n"
        self.assertEqual(mod.read_lock(text), {"repo": "r", "commit": "c", "lib_repo": "l", "lib_commit": "lc"})

    def test_a_missing_key_fails(self):
        with self.assertRaisesRegex(ValueError, "lib_commit"):
            mod.read_lock("repo = r\ncommit = c\nlib_repo = l\n")


class StagePairs(unittest.TestCase):
    def test_without_cargo_target_dir_nothing_is_copied(self):
        self.assertEqual(mod.stage_pairs("/tree", None, ["tasks-hub.exe"]), [])
        self.assertEqual(mod.stage_pairs("/tree", "", ["tasks-hub.exe"]), [])

    def test_each_program_goes_to_the_same_place_below_target_debug_of_the_tree(self):
        with tempfile.TemporaryDirectory(prefix="tasks-desktop-browser-profile-") as tmp:
            tree, built = pathlib.Path(tmp, "tree"), pathlib.Path(tmp, "built")
            pairs = mod.stage_pairs(tree, str(built), ["tasks-hub.exe", "examples/setup-hub.exe"])
            self.assertEqual(
                pairs,
                [
                    (built / "debug" / "tasks-hub.exe", tree / "target" / "debug" / "tasks-hub.exe"),
                    (built / "debug" / "examples/setup-hub.exe", tree / "target" / "debug" / "examples/setup-hub.exe"),
                ],
            )

    def test_the_target_of_the_tree_itself_is_not_copied_onto_itself(self):
        with tempfile.TemporaryDirectory(prefix="tasks-desktop-browser-profile-") as tmp:
            tree = pathlib.Path(tmp)
            self.assertEqual(mod.stage_pairs(tree, str(tree / "target"), ["tasks-hub.exe"]), [])


class CiSheets(unittest.TestCase):
    def write(self, folder, name, engine):
        text = f'return {{\n  id = "tasks.{name}",\n  engine = "{engine}",\n  steps = {{}},\n}}\n'
        pathlib.Path(folder, name + ".sheet.lua").write_text(text, encoding="utf-8")

    def test_browser_sheets_without_live_and_timing_sheets(self):
        with tempfile.TemporaryDirectory(prefix="tasks-desktop-browser-profile-") as tmp:
            self.write(tmp, "lists", "browser")
            self.write(tmp, "board-ink-live", "browser")
            self.write(tmp, "perf-small", "browser")
            self.write(tmp, "link-start-error", "desktop")
            self.write(tmp, "attach-screenshot", "browser")
            pathlib.Path(tmp, "features.lua").write_text("return {}\n", encoding="utf-8")
            self.assertEqual(mod.ci_sheets(tmp), ["attach-screenshot", "lists"])

    def test_the_sheets_of_the_repository_hold_a_known_one_and_no_perf_or_live(self):
        names = mod.ci_sheets(os.path.join(HERE, "..", "TESTS", "sheets"))
        self.assertIn("learn-tab", names)
        self.assertFalse([n for n in names if n.startswith("perf-") or n.endswith("-live")])
        self.assertNotIn("link-start-error", names)

    def test_the_command_writes_lf_only_names(self):
        # a CR at the end of a name made the job sheets refuse every sheet on Windows (run 49699306221)
        out = subprocess.run(
            [sys.executable, os.path.join(HERE, "browser-profile.py"), "sheets", "--root", os.path.join(HERE, "..")],
            capture_output=True,
            check=True,
        ).stdout
        self.assertNotIn(b"\r", out)
        self.assertEqual(out.decode().splitlines(), mod.ci_sheets(os.path.join(HERE, "..", "TESTS", "sheets")))


class RunSheets(unittest.TestCase):
    def test_the_script_comes_from_the_option_then_testing_nvim_dir_then_repos_dir(self):
        env = {"TESTING_NVIM_DIR": "/t", "REPOS_DIR": "/r"}
        self.assertEqual(mod.testing_script("/given.lua", env), "/given.lua")
        self.assertEqual(mod.testing_script(None, env), str(pathlib.Path("/t", "scripts", "testing.lua")))
        self.assertEqual(
            mod.testing_script(None, {"REPOS_DIR": "/r"}), str(pathlib.Path("/r", "testing.nvim", "scripts", "testing.lua"))
        )
        with self.assertRaises(SystemExit):
            mod.testing_script(None, {})

    def test_every_sheet_goes_as_its_own_argument_and_the_run_is_strict(self):
        argv = mod.sheets_argv("t.lua", "/root", ["lists", "learn-tab"])
        self.assertEqual(argv[:9], ["nvim", "-n", "-i", "NONE", "--headless", "-u", "NONE", "-l", "t.lua"])
        self.assertEqual(argv[9:], ["sheets", "run", "--sheet", "lists", "--sheet", "learn-tab", "--root", "/root", "--strict"])

    def test_no_sheet_is_an_error_not_a_green_step(self):
        with self.assertRaises(SystemExit):
            mod.sheets_argv("t.lua", "/root", [])

    def test_the_command_runs_the_sheets_of_the_ci(self):
        # the step and the job run the same sheets: run-sheets hands ci_sheets to the script, which here only echoes
        if shutil.which("nvim") is None:
            why = "no nvim on this machine (job hygiene): the tests of sheets_argv check the command"
            print(f"n/a  {why}")  # CI-16: a case that does not apply says so in the output
            self.skipTest(why)
        with tempfile.TemporaryDirectory(prefix="tasks-desktop-browser-profile-") as tmp:
            script = pathlib.Path(tmp, "echo.lua")
            script.write_text('io.write(table.concat(arg, " "))\n', encoding="utf-8")
            out = subprocess.run(
                [sys.executable, os.path.join(HERE, "browser-profile.py"), "run-sheets", "--root", os.path.join(HERE, ".."),
                 "--testing", str(script)],
                capture_output=True,
                check=True,
            ).stdout.decode()
        names = mod.ci_sheets(os.path.join(HERE, "..", "TESTS", "sheets"))
        self.assertEqual(out.split("--sheet ")[1:][-1].split(" ")[0], names[-1])
        self.assertEqual(out.count("--sheet "), len(names))
        self.assertTrue(out.endswith("--strict"))
        for name in mod.CI_EXCLUDED:
            self.assertNotIn(f"--sheet {name} ", out)


SHEETS = os.path.join(HERE, "..", "TESTS", "sheets")
TASK_ID = re.compile(r"^tasks-desktop/[a-z0-9][a-z0-9-]*$")


def task_vault():
    """The tasks-vault of this machine (TASKS_VAULT, else REPOS_DIR/tasks-vault), or None (as on the hosted runner)."""
    for folder in (os.environ.get("TASKS_VAULT"), os.path.join(os.environ.get("REPOS_DIR", ""), "tasks-vault")):
        if folder and os.path.isdir(os.path.join(folder, "tasks-desktop")):
            return folder
    return None


def on_main(vault, path):
    """`path` exists on origin/main of the vault (the shared checkout is not pulled, its origin/main is fetched)."""
    found = subprocess.run(["git", "-C", vault, "cat-file", "-e", "origin/main:" + path], capture_output=True)
    return found.returncode == 0


class CiExcluded(unittest.TestCase):
    def test_an_excluded_sheet_is_left_out(self):
        with tempfile.TemporaryDirectory(prefix="tasks-desktop-browser-profile-") as tmp:
            for name in ("lists", "reports"):
                pathlib.Path(tmp, name + ".sheet.lua").write_text('return {\n  engine = "browser",\n}\n', encoding="utf-8")
            self.assertEqual(mod.ci_sheets(tmp, {"reports": ("tasks-desktop/x", "why")}), ["lists"])
            self.assertEqual(mod.ci_sheets(tmp, {}), ["lists", "reports"])

    def test_every_entry_is_a_sheet_with_a_task_and_a_reason(self):
        for name, (task, why) in mod.CI_EXCLUDED.items():
            self.assertTrue(os.path.isfile(os.path.join(SHEETS, name + ".sheet.lua")), f"{name} is no sheet")
            self.assertRegex(task, TASK_ID)
            self.assertTrue(why.strip(), f"{name} names no reason")

    def test_every_task_of_an_entry_is_still_open(self):
        vault = task_vault()
        if vault is None:
            self.skipTest("no tasks-vault at hand (TASKS_VAULT, REPOS_DIR/tasks-vault): only the form is checked")
        for name, (task, _) in mod.CI_EXCLUDED.items():
            area, slug = task.split("/", 1)
            self.assertTrue(
                on_main(vault, f"{area}/ROADMAP/tasks/{slug}.md"),
                f"{name}: {task} is not an open task on origin/main of {vault} (done or missing): "
                "bring the sheet back or name an open task",
            )


if __name__ == "__main__":
    unittest.main()
