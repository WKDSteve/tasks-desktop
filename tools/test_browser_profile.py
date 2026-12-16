import importlib.util
import os
import pathlib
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


if __name__ == "__main__":
    unittest.main()
