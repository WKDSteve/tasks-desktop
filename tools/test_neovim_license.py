"""tools/neovim-LICENSE.txt is LICENSE.txt of Neovim's tag, word for word, so its tabs stay. The control character check
passes over the file (`--allow` in ci.yml and .testing.lua); this holds it to nothing but tabs.

    python -m unittest discover tools
"""

import importlib.util
import pathlib
import unittest

TOOLS = pathlib.Path(__file__).resolve().parent
LICENCE = "tools/neovim-LICENSE.txt"
spec = importlib.util.spec_from_file_location("check_control_chars", TOOLS / "check-control-chars.py")
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)


class NeovimLicence(unittest.TestCase):
    def test_it_holds_tabs_and_no_other_control_character(self):
        codes = {code for _, code in check.problems(LICENCE, (TOOLS.parent / LICENCE).read_bytes())}
        self.assertEqual(codes, {0x09})

    def test_every_call_of_the_check_passes_over_it(self):
        # the check itself is appkit's file, word for word: the exception is in the calls
        for name in (".github/workflows/ci.yml", ".testing.lua"):
            text = (TOOLS.parent / name).read_text(encoding="utf-8")
            calls = [line for line in text.splitlines() if "tools/check-control-chars.py" in line]
            self.assertTrue(calls, name)
            for line in calls:
                self.assertRegex(line, r'--allow"?,? "?tools/neovim-LICENSE\.txt', name)


if __name__ == "__main__":
    unittest.main()
