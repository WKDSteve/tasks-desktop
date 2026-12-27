"""Tests of tools/rolling-files.py: which files a rolling build publishes, and when it publishes nothing."""

import importlib.util
import pathlib
import subprocess
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
TOOL = HERE / "rolling-files.py"
SPEC = importlib.util.spec_from_file_location("rolling_files", TOOL)
rolling = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rolling)

ALL = [*rolling.FILES.values(), rolling.SHELL]
NO_MAC_FILE = [rolling.FILES["windows"], rolling.FILES["linux"], rolling.SHELL]
ALL = [*rolling.FILES.values(), rolling.SHELL]
NO_MAC_FILE = [rolling.FILES["windows"], rolling.FILES["linux"], rolling.SHELL]


class Decide(unittest.TestCase):
    def test_all_files_with_the_mac(self):
        self.assertEqual(rolling.decide(ALL, True), [])

    def test_without_the_mac(self):
        self.assertEqual(rolling.decide(NO_MAC_FILE, False), [])

    def test_a_mac_that_is_part_of_the_build_needs_its_file(self):
        self.assertEqual(rolling.decide(NO_MAC_FILE, True), [f"{rolling.FILES['macos']} is missing"])

    def test_a_late_mac_file_stops_everything(self):
        self.assertEqual(rolling.decide(ALL, False),
                         [f"{rolling.FILES['macos']} is there, but the Mac is not part of this build"])

    def test_windows_and_linux_are_never_left_out(self):
        for leg in ("windows", "linux"):
            present = [name for name in ALL if name != rolling.FILES[leg]]
            self.assertIn(f"{rolling.FILES[leg]} is missing", rolling.decide(present, True))

    def test_the_window_program_is_never_left_out(self):
        for present, macos in ((ALL, True), (NO_MAC_FILE, False)):
            without = [name for name in present if name != rolling.SHELL]
            self.assertEqual(rolling.decide(without, macos), [f"{rolling.SHELL} is missing"])

    def test_a_file_nobody_expects_stops_everything(self):
        self.assertEqual(rolling.decide([*ALL, "extra.zip"], True), ["unexpected file extra.zip"])


class Main(unittest.TestCase):
    def run_tool(self, present, macos):
        with tempfile.TemporaryDirectory() as folder:
            root = pathlib.Path(folder)
            (root / "dist").mkdir()
            for name in present:
                (root / "dist" / name).write_bytes(b"x")
            (root / "notes.md").write_text("The words.\n", encoding="utf-8", newline="")
            ran = subprocess.run(
                [sys.executable, str(TOOL), "--dist", str(root / "dist"), "--macos", macos,
                 "--notes", str(root / "notes.md"), "--notes-out", str(root / "out.md")],
                capture_output=True, check=False)
            out = root / "out.md"
            page = out.read_text(encoding="utf-8") if out.exists() else None
            return ran.returncode, ran.stdout.decode("utf-8").split("\n")[:-1], page

    def test_with_a_mac_the_page_keeps_its_words_and_nothing_is_kept(self):
        self.assertEqual(self.run_tool(ALL, "true"), (0, ["expect=4", "keep="], "The words.\n"))

    def test_without_a_mac_the_earlier_file_is_kept_and_the_page_says_so_first(self):
        code, out, page = self.run_tool(NO_MAC_FILE, "false")
        self.assertEqual((code, out), (0, ["expect=3", f"keep={rolling.FILES['macos']}"]))
        self.assertTrue(page.startswith("> **This build has no macOS file of its own.**"), page)
        self.assertTrue(page.endswith("\n\nThe words.\n"), page)

    def test_a_missing_file_gives_no_number_and_no_page(self):
        self.assertEqual(self.run_tool(NO_MAC_FILE, "true"), (1, [], None))

    def test_a_wait_that_said_nothing_publishes_nothing(self):
        for said in ("", "True", "maybe"):
            self.assertEqual(self.run_tool(NO_MAC_FILE, said), (2, [], None), said)


if __name__ == "__main__":
    unittest.main()
