"""What tools/test-engine-bundle.py takes as the same answer of two programs."""

import importlib.util
import json
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("test_engine_bundle", Path(__file__).parent / "test-engine-bundle.py")
BUNDLE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BUNDLE)


def hello(nvim, plugin="testing.nvim"):
    return json.dumps({"engine": {"git": "unknown", "nvim": nvim, "version": "0.1.0-dev"}, "plugin": plugin})


class Settled(unittest.TestCase):
    def test_another_neovim_is_the_same_answer(self):
        self.assertEqual(BUNDLE.settled(hello("0.12.6")), BUNDLE.settled(hello("0.12.2")))

    def test_the_rest_of_the_answer_still_counts(self):
        self.assertNotEqual(BUNDLE.settled(hello("0.12.6")), BUNDLE.settled(hello("0.12.6", "other.nvim")))


if __name__ == "__main__":
    unittest.main()
