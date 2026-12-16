"""Tests of tools/release-kit-dir.py: the folder of the pinned release-kit, read from `cargo metadata`."""

import contextlib
import importlib.util
import io
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("release_kit_dir", HERE / "release-kit-dir.py")
kit_dir = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(kit_dir)

REAL_RUN = subprocess.run


def metadata_of(manifest: pathlib.Path) -> str:
    """What `cargo metadata` says: appkit-hub from git, and a crate whose description is not in a Windows code page (as
    in the Tauri tree; the byte 0x81 of the UTF-8 of "ぁ" has no character in cp1252)."""
    return json.dumps(
        {
            "packages": [
                {"name": "some-crate", "source": "registry+x", "manifest_path": "x", "description": "ぁ → ok"},
                {"name": "appkit-hub", "source": "git+https://x", "manifest_path": str(manifest)},
            ]
        },
        ensure_ascii=False,
    )


class ReleaseKitDir(unittest.TestCase):
    def test_metadata_in_utf8_is_read_on_a_runner_whose_code_page_is_cp1252(self):
        with tempfile.TemporaryDirectory() as root:
            root = pathlib.Path(root)
            manifest = root / "crates" / "appkit-hub" / "Cargo.toml"
            manifest.parent.mkdir(parents=True)
            manifest.write_text("", encoding="utf-8")
            (root / "release-kit" / "scripts").mkdir(parents=True)
            (root / "release-kit" / "scripts" / "install.sh").write_text("", encoding="utf-8")
            out = root / "metadata.json"
            out.write_bytes(metadata_of(manifest).encode("utf-8"))

            def runner(args, **kwargs):
                # The child prints the metadata as cargo does (UTF-8); a text run without an encoding decodes it with
                # the code page of a Windows runner.
                if kwargs.get("text") and "encoding" not in kwargs:
                    kwargs["encoding"] = "cp1252"
                child = [sys.executable, "-c", f"import sys; sys.stdout.buffer.write(open({str(out)!r}, 'rb').read())"]
                return REAL_RUN(child, **kwargs)

            printed = io.StringIO()
            with mock.patch.object(kit_dir.subprocess, "run", runner), contextlib.redirect_stdout(printed):
                code = kit_dir.main()
            self.assertEqual(code, 0)
            self.assertEqual(printed.getvalue().strip(), (root / "release-kit").as_posix())


if __name__ == "__main__":
    unittest.main()
