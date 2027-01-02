import importlib.util
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SPEC = importlib.util.spec_from_file_location("build_mobile", Path(__file__).with_name("build-mobile.py"))
build_mobile = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(build_mobile)

GOOD = "repo = https://github.com/WKDSteve/tasks-mobile\ncommit = " + "a" * 40 + "\n"


class Targets(unittest.TestCase):
    def test_the_page_of_the_hub_and_the_page_of_the_app_have_their_own_pin_and_folder(self):
        hub, app = build_mobile.target(False), build_mobile.target(True)
        self.assertEqual(hub[0:3], (build_mobile.ROOT / "mobile.lock", "build", "dist"))
        self.assertEqual(app[0:3], (build_mobile.ROOT / "mobile" / "mobile.lock", "build:shell", "dist-shell"))
        self.assertEqual(app[3], build_mobile.ROOT / "mobile" / "dist-page")

    def test_the_pin_of_the_app_reads(self):
        repo, commit = build_mobile.read_pins(build_mobile.target(True)[0])
        self.assertEqual(repo, "https://github.com/WKDSteve/tasks-mobile")
        self.assertRegex(commit, "^[0-9a-f]{40}$")


class ReadPins(unittest.TestCase):
    def pins(self, text):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "mobile.lock"
            path.write_text(text, encoding="utf-8")
            return build_mobile.read_pins(path)

    def test_reads_repo_and_commit(self):
        self.assertEqual(self.pins("# c\n" + GOOD), ("https://github.com/WKDSteve/tasks-mobile", "a" * 40))

    def test_refuses_what_is_not_a_full_commit_or_a_github_address(self):
        for bad in [
            GOOD.replace("a" * 40, "abc1234"),
            GOOD.replace("a" * 40, "A" * 40),
            GOOD.replace("https://github.com", "http://github.com"),
            GOOD.replace("https://github.com/WKDSteve/tasks-mobile", "https://evil.example/x/y"),
            GOOD.replace("tasks-mobile", "tasks-mobile; rm -rf /"),
            "repo https://github.com/a/b\n",
            "",
        ]:
            with self.assertRaises(ValueError, msg=bad):
                self.pins(bad)


class RemoveTree(unittest.TestCase):
    def test_removes_read_only_files_as_git_leaves_them(self):
        import os
        import stat

        with tempfile.TemporaryDirectory() as d:
            tree = Path(d) / "clone" / ".git" / "objects"
            tree.mkdir(parents=True)
            pack = tree / "pack.idx"
            pack.write_text("x", encoding="utf-8")
            os.chmod(pack, stat.S_IREAD)
            build_mobile.remove_tree(Path(d) / "clone")
            self.assertFalse((Path(d) / "clone").exists())


class OnMain(unittest.TestCase):
    def test_only_a_commit_of_main_counts(self):
        with tempfile.TemporaryDirectory() as folder:

            def git(*args):
                base = ["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"]
                done = subprocess.run([*base, "-c", "core.hooksPath=none", *args], cwd=folder, check=True, capture_output=True, text=True)
                return done.stdout.strip()

            git("init", "--quiet")
            git("commit", "--quiet", "--allow-empty", "-m", "landed")
            landed = git("rev-parse", "HEAD")
            git("update-ref", "refs/remotes/origin/main", landed)
            git("commit", "--quiet", "--allow-empty", "-m", "not landed")
            self.assertTrue(build_mobile.on_main(folder, landed))
            self.assertFalse(build_mobile.on_main(folder, git("rev-parse", "HEAD")))
            self.assertFalse(build_mobile.on_main(folder, "0" * 40))


class BuildEnv(unittest.TestCase):
    def test_the_page_is_told_its_commit_and_its_day_but_not_for_a_changed_checkout(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ, {"APP_COMMIT": "f" * 40, "APP_DATE": "x"}):

            def git(*args):
                base = ["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"]
                when = {**os.environ, "GIT_COMMITTER_DATE": "2026-12-29T01:30:00+01:00"}
                done = subprocess.run([*base, "-c", "core.hooksPath=none", *args], cwd=d, check=True, capture_output=True, text=True, env=when)
                return done.stdout.strip()

            git("init", "--quiet")
            git("commit", "--quiet", "--allow-empty", "-m", "one")
            env = build_mobile.build_env(d)
            self.assertEqual((env["APP_COMMIT"], env["APP_DATE"]), (git("rev-parse", "HEAD"), "2026-12-29T00:30:00Z"))
            self.assertIn("PATH", {key.upper() for key in env})
            (Path(d) / "changed.txt").write_text("x", encoding="utf-8")
            env = build_mobile.build_env(d)
            self.assertNotIn("APP_COMMIT", env)
            self.assertNotIn("APP_DATE", env)


class CopyPage(unittest.TestCase):
    def test_copies_the_page_and_nothing_else_into_an_emptied_folder(self):
        with tempfile.TemporaryDirectory() as d:
            dist, out = Path(d) / "dist", Path(d) / "out"
            (dist / "assets").mkdir(parents=True)
            (dist / "icons").mkdir()
            (dist / "other").mkdir()
            for name in ["index.html", "manifest.webmanifest", "sw.js", "secret.txt", "assets/a.js", "icons/i.svg", "other/x.js"]:
                (dist / name).write_text("x", encoding="utf-8")
            out.mkdir()
            (out / "stale.js").write_text("old", encoding="utf-8")
            copied = build_mobile.copy_page(dist, out)
            self.assertEqual(sorted(copied), ["assets/a.js", "icons/i.svg", "index.html", "manifest.webmanifest", "sw.js"])
            self.assertFalse((out / "stale.js").exists())
            self.assertFalse((out / "secret.txt").exists())

    def test_the_vault_part_goes_beside_the_page_of_the_app_whole_or_not_at_all(self):
        with tempfile.TemporaryDirectory() as d:
            built, out = Path(d) / "dist-phone", Path(d) / "out"
            built.mkdir()
            out.mkdir()
            for name in build_mobile.VAULT_FILES:
                (built / name).write_text(name, encoding="utf-8")
            (built / "other.js").write_text("x", encoding="utf-8")
            self.assertEqual(build_mobile.copy_vault(built, out), [f"vault/{n}" for n in build_mobile.VAULT_FILES])
            self.assertEqual(sorted(p.name for p in (out / "vault").iterdir()), sorted(build_mobile.VAULT_FILES))
            (built / "worker.js").unlink()
            build_mobile.remove_tree(out / "vault")
            with self.assertRaises(FileNotFoundError):
                build_mobile.copy_vault(built, out)

    def test_refuses_a_build_without_index(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(FileNotFoundError):
                build_mobile.copy_page(Path(d), Path(d) / "out")


if __name__ == "__main__":
    unittest.main()
