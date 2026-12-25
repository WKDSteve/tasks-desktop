import importlib.util
import io
import re
import tarfile
import unittest
import zipfile
import urllib.error
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("pack_engine", Path(__file__).with_name("pack-engine.py"))
pack_engine = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pack_engine)


def http_error(code):
    return urllib.error.HTTPError("https://x/nvim.zip", code, "msg", {}, io.BytesIO(b""))


class Answer:
    def __init__(self, body):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return self.body


class Server:
    """Answers in turn: an exception is raised, bytes are the body."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.calls = 0

    def __call__(self, request, timeout):
        self.calls += 1
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return Answer(answer)


class Fetch(unittest.TestCase):
    def run_fetch(self, server):
        slept = []
        body = pack_engine.fetch("https://x/nvim.zip", open_url=server, sleep=slept.append, waits=(1, 2, 3))
        return body, slept

    def test_a_gateway_timeout_is_tried_again_and_the_body_comes(self):
        server = Server(http_error(504), urllib.error.URLError("reset"), b"zip")
        body, slept = self.run_fetch(server)
        self.assertEqual(body, b"zip")
        self.assertEqual(slept, [1, 2])
        self.assertEqual(server.calls, 3)

    def test_too_many_requests_is_passing_too(self):
        body, slept = self.run_fetch(Server(http_error(429), b"zip"))
        self.assertEqual((body, slept), (b"zip", [1]))

    def test_a_wrong_address_ends_at_once(self):
        server = Server(http_error(404), b"never")
        with self.assertRaises(urllib.error.HTTPError):
            self.run_fetch(server)
        self.assertEqual(server.calls, 1)

    def test_it_gives_up_after_the_last_wait(self):
        server = Server(*[http_error(503)] * 4)
        with self.assertRaises(urllib.error.HTTPError) as caught:
            self.run_fetch(server)
        self.assertEqual(caught.exception.code, 503)
        self.assertEqual(server.calls, 4)


def tar_gz(files):
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as archive:
        for name, body in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(body)
            archive.addfile(info, io.BytesIO(body))
        link = tarfile.TarInfo("nvim-linux-x86_64/bin/link")
        link.type = tarfile.SYMTYPE
        link.linkname = "nvim"
        archive.addfile(link)
    return out.getvalue()


def zip_of(files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name, body in files.items():
            archive.writestr(name, body)
    return out.getvalue()


class Testing(unittest.TestCase):
    """The part of testing.nvim: what is in it, and that the smoke test sees a module that is missing."""

    def test_its_pin_is_a_commit_and_the_files_are_the_entry_the_licence_and_lua(self):
        pins = pack_engine.read_pins(pack_engine.ROOT / "engine.lock")
        self.assertRegex(pins["testing_commit"], r"^[0-9a-f]{40}$")
        files = pack_engine.TESTING_FILES
        self.assertEqual(len(files), len(set(files)))
        rest = [f for f in files if not (f.startswith("lua/testing/") and f.endswith(".lua"))]
        self.assertEqual(rest, ["LICENSE", "scripts/testing.lua"])

    def smoke(self):
        path = Path(__file__).with_name("test-engine-bundle.py")
        spec = importlib.util.spec_from_file_location("test_engine_bundle", path)
        smoke = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(smoke)
        return smoke

    def test_two_answers_a_second_apart_are_the_same_and_another_state_is_not(self):
        answer = '{"generated": "%s", "machines": [{"id": "pc", "checked": "%s", "state": "%s"}]}'
        settled = self.smoke().settled
        first = settled(answer % ("10:00:01", "10:00:01", "online"))
        self.assertEqual(first, settled(answer % ("10:00:02", "10:00:02", "online")))
        self.assertNotEqual(first, settled(answer % ("10:00:01", "10:00:01", "offline")))
        self.assertEqual(settled('{"generated_at": "1", "kind": "hello"}'), {"kind": "hello"})
        self.assertEqual(settled("usage: x"), "usage: x")

    def test_a_loaded_module_without_a_file_is_named(self):
        import tempfile

        smoke = self.smoke()
        with tempfile.TemporaryDirectory() as tmp:
            lua = Path(tmp) / "lua" / "testing"
            (lua / "export").mkdir(parents=True)
            (lua / "cli.lua").write_text("")
            (lua / "export" / "init.lua").write_text("")
            loaded = ["testing.cli", "testing.export", "testing.export.call"]
            self.assertEqual(smoke.not_packed(loaded, Path(tmp)), ["testing.export.call"])


class Targets(unittest.TestCase):
    def lock(self):
        return pack_engine.read_pins(pack_engine.ROOT / "tools" / "nvim.lock")

    def test_the_lock_has_a_build_for_every_system_of_one_version(self):
        for target in pack_engine.TARGETS:
            pins = pack_engine.pins_for(self.lock(), target)
            self.assertRegex(pins["sha256"], r"^[0-9a-f]{64}$", target)
            self.assertIn(f"/{pins['version']}/", pins["url"], target)
        sums = {pack_engine.pins_for(self.lock(), t)["sha256"] for t in pack_engine.TARGETS}
        self.assertEqual(len(sums), 3)

    def test_a_system_without_a_build_in_the_lock_is_refused(self):
        with self.assertRaises(SystemExit) as caught:
            pack_engine.pins_for({"version": "v1", "url": "u", "sha256": "s"}, "linux")
        self.assertIn("linux_x86_64_url", str(caught.exception))

    def test_a_tar_gz_of_linux_keeps_the_program_and_the_lua_runtime_without_links(self):
        data = tar_gz(
            {
                "nvim-linux-x86_64/bin/nvim": b"program",
                "nvim-linux-x86_64/bin/xxd": b"cut",
                "nvim-linux-x86_64/share/nvim/runtime/lua/vim/shared.lua": b"lua",
                "nvim-linux-x86_64/share/nvim/runtime/lua/vim/_meta/api.lua": b"cut",
                "nvim-linux-x86_64/share/nvim/runtime/doc/x.txt": b"cut",
            }
        )
        files, _ = pack_engine.nvim_files(data, "linux")
        self.assertEqual(sorted(files), ["nvim/bin/nvim", "nvim/share/nvim/runtime/lua/vim/shared.lua"])

    def test_a_zip_of_windows_still_needs_its_exe_and_dll(self):
        data = zip_of({"nvim-win64/bin/nvim.exe": b"p", "nvim-win64/bin/lua51.dll": b"d", "nvim-win64/bin/nvim": b"x"})
        files, _ = pack_engine.nvim_files(data, "windows")
        self.assertEqual(sorted(files), ["nvim/bin/lua51.dll", "nvim/bin/nvim.exe"])

    def test_the_full_neovim_is_unpacked_without_its_top_folder_and_its_program_runs(self):
        import tempfile
        from pathlib import Path

        data = tar_gz({"nvim-linux-x86_64/bin/nvim": b"program", "nvim-linux-x86_64/share/nvim/runtime/doc/x.txt": b"doc"})
        with tempfile.TemporaryDirectory() as tmp:
            pack_engine.unpack_full(data, Path(tmp))
            self.assertEqual((Path(tmp) / "share/nvim/runtime/doc/x.txt").read_bytes(), b"doc")
            self.assertTrue((Path(tmp) / "bin" / "nvim").stat().st_mode & 0o100 or __import__("os").name == "nt")

    def test_a_member_that_leads_out_of_the_folder_is_refused(self):
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as tmp, self.assertRaises(SystemExit):
            pack_engine.unpack_full(zip_of({"top/../../evil": b"x"}), Path(tmp))

    def test_an_archive_without_the_program_of_its_system_is_refused(self):
        with self.assertRaises(SystemExit):
            pack_engine.nvim_files(zip_of({"nvim-win64/bin/nvim.exe": b"p"}), "linux")


if __name__ == "__main__":
    unittest.main()
