"""Tests of tools/check-rolling-workflow.py: each guard, taken out of a good workflow, is reported."""

import importlib.util
import pathlib
import unittest

HERE = pathlib.Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("check_rolling_workflow", HERE / "check-rolling-workflow.py")
check = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(check)

GOOD = """jobs:
  prepare:
    runs-on: ubuntu-latest
  build:
    strategy:
      matrix:
        include:
          - name: linux
            runs-on: ubuntu-22.04
            experimental: false
          - name: macos
            experimental: false
    steps:
      - run: |
          cargo build --release --locked -p tasks-app
          echo "TASKS_DESKTOP_SHELL_SHA256=${sum%% *}" >> "$GITHUB_ENV"
      - run: cargo build --release --locked -p tasks-hub
      - run: |
          cp "target/release/$PROGRAM" LICENSE stage/
          cp ui/node_modules/appkit-ui/THIRD_PARTY_NOTICES.md stage/
          tar -tzf "dist/$ASSET" > stage.list
          grep -qx "./$PROGRAM" stage.list
      - uses: actions/upload-artifact@x
        with:
          name: rolling-${{ matrix.name }}-${{ needs.prepare.outputs.short }}
  wait:
    needs: prepare
    outputs:
      optional: ${{ steps.wait.outputs.optional }}
    steps:
      - id: wait
        uses: WKDSteve/appkit/release-kit/wait-legs@x
  publish:
    needs: [prepare, wait]
    if: ${{ needs.prepare.outputs.current == 'true' }}
    steps:
      - uses: actions/download-artifact@x
        with:
          name: rolling-windows-${{ needs.prepare.outputs.short }}
      - uses: actions/download-artifact@x
        with:
          name: rolling-linux-${{ needs.prepare.outputs.short }}
      - if: needs.wait.outputs.optional == 'true'
        uses: actions/download-artifact@x
        with:
          name: rolling-macos-${{ needs.prepare.outputs.short }}
      - name: Which files go up
        id: files
        env:
          MACOS: ${{ needs.wait.outputs.optional }}
        run: |
          test -f dist/tasks-hub-windows-x86_64.exe
          test -s dist/tasks-app-windows-x86_64.exe
          test -f dist/tasks-hub-x86_64-unknown-linux-gnu.tar.gz
          python tools/rolling-files.py --dist dist --macos "$MACOS" --notes .github/rolling-notes.md \\
            --notes-out rolling-notes.md >> "$GITHUB_OUTPUT"
      - run: |
          tar -xzf dist/*x86_64-unknown-linux-gnu.tar.gz -C notices
      - uses: WKDSteve/appkit/release-kit/publish@x
        with:
          expect: ${{ steps.files.outputs.expect }}
          keep: ${{ steps.files.outputs.keep }}
          notices: notices/THIRD_PARTY_NOTICES.md
          notes-file: rolling-notes.md
"""


class CheckRollingWorkflow(unittest.TestCase):
    def test_the_good_workflow_passes(self):
        self.assertEqual(check.problems(GOOD), [])

    def test_the_real_workflow_passes(self):
        text = (HERE.parent / ".github" / "workflows" / "rolling.yml").read_text(encoding="utf-8")
        self.assertEqual(check.problems(text), [])

    def assert_reported(self, text, words):
        found = check.problems(text)
        self.assertTrue(any(words in line for line in found), found)

    def test_publish_that_would_run_over_a_red_wait(self):
        for cond in ("always()", "!cancelled()"):
            text = GOOD.replace("if: ${{ needs.prepare.outputs.current == 'true' }}",
                                "if: ${{ " + cond + " && needs.prepare.outputs.current == 'true' }}")
            self.assert_reported(text, "a status function would pass a red wait")

    def test_publish_that_does_not_wait(self):
        self.assert_reported(GOOD.replace("needs: [prepare, wait]", "needs: [prepare, build]"), "need [prepare, wait]")
        self.assert_reported(GOOD.replace("release-kit/wait-legs@x", "release-kit/other@x"), "no job runs release-kit/wait-legs")
        self.assert_reported(GOOD.replace("    needs: prepare\n    outputs:", "    needs: prepare\n    permissions:\n      actions: read\n    outputs:"),
                             "no rights of its own")

    def test_artifact_names_not_bound_to_the_commit(self):
        self.assert_reported(GOOD.replace("-${{ needs.prepare.outputs.short }}\n  wait", "\n  wait"), "artifact name")
        self.assert_reported(GOOD.replace("name: rolling-linux-${{ needs.prepare.outputs.short }}", "name: rolling-linux"),
                             "the linux artifact is not taken by a name")

    def test_a_mac_artifact_that_could_slip_in(self):
        self.assert_reported(GOOD.replace("      - if: needs.wait.outputs.optional == 'true'\n        uses:", "      - uses:"),
                             "although the Mac may not be part")
        self.assert_reported(GOOD.replace("name: rolling-windows-${{ needs.prepare.outputs.short }}", "pattern: rolling-*"),
                             "downloads by pattern")

    def test_a_listing_piped_into_grep_q(self):
        piped = GOOD.replace('tar -tzf "dist/$ASSET" > stage.list',
                             'tar -tzf "dist/$ASSET" | grep -qx "./$PROGRAM"')
        self.assert_reported(piped, "piped into grep -q")

    def test_no_publish_job(self):
        self.assertEqual(check.problems("jobs:\n  build:\n    x: 1\n"), ["no publish job"])


class CheckNotices(unittest.TestCase):
    def test_an_archive_without_the_notices_copy_is_reported(self):
        for text, check_it in ((GOOD, check.problems), (RELEASE, check.release_problems)):
            bare = text.replace("          cp ui/node_modules/appkit-ui/THIRD_PARTY_NOTICES.md stage/\n", "")
            self.assertTrue(any("without" in p and "THIRD_PARTY_NOTICES" in p for p in check_it(bare)), text[:20])

    def test_publish_without_the_notices_input_is_reported(self):
        for text, check_it in ((GOOD, check.problems), (RELEASE, check.release_problems)):
            bare = text.replace("          notices: notices/THIRD_PARTY_NOTICES.md\n", "")
            self.assertIn("publish: no `notices: notices/THIRD_PARTY_NOTICES.md`", check_it(bare))

    def test_publish_without_the_notices_unpack_is_reported(self):
        for text, check_it in ((GOOD, check.problems), (RELEASE, check.release_problems)):
            bare = text.replace("          tar -xzf dist/*x86_64-unknown-linux-gnu.tar.gz -C notices\n", "          true\n")
            self.assertTrue(any("unpacks the Linux archive" in p for p in check_it(bare)))


RELEASE = """jobs:
  build:
    runs-on: [self-hosted, windows]
    steps:
      - run: |
          file="$(sh tools/pack-windows.sh target/release/tasks-hub.exe "$VERSION")"
  smoke:
    needs: [check, build]
    steps:
      - run: |
          node tools/run-with-temp.mjs -- pwsh -NoProfile -File scripts/test-install.ps1 "$file" -Version "$VERSION"
  build-unix:
    strategy:
      matrix:
        include:
          - name: linux
            triple: x86_64-unknown-linux-gnu
            experimental: false
          - name: macos
            triple: aarch64-apple-darwin
            experimental: false
    steps:
      - run: |
          cp target/release/tasks-hub LICENSE stage/
          cp ui/node_modules/appkit-ui/THIRD_PARTY_NOTICES.md stage/
          tar -tzf "dist/$name" > stage.list
          grep -qx "./tasks-hub" stage.list
  publish:
    needs: [check, build, smoke, build-unix]
    if: ${{ !cancelled() && needs.check.result == 'success' && needs.build.result == 'success' && needs.smoke.result == 'success' && needs.build-unix.result != 'failure' }}
    steps:
      - run: |
          test -f "dist/tasks-hub-${VERSION}-x86_64-pc-windows-msvc.zip" || exit 1
          test -f "dist/tasks-hub-${VERSION}-x86_64-unknown-linux-gnu.tar.gz" || exit 1
          test -f "dist/tasks-hub-${VERSION}-aarch64-apple-darwin.tar.gz" || exit 1
      - run: |
          tar -xzf dist/*x86_64-unknown-linux-gnu.tar.gz -C notices
      - uses: WKDSteve/appkit/release-kit/publish@x
        with:
          expect: 3
          notices: notices/THIRD_PARTY_NOTICES.md
"""


class CheckReleaseWorkflow(unittest.TestCase):
    def test_the_good_release_passes(self):
        self.assertEqual(check.release_problems(RELEASE), [])

    def test_the_real_release_passes(self):
        text = (HERE.parent / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
        self.assertEqual(check.release_problems(text), [])

    def test_release_publish_without_a_guard(self):
        found = check.release_problems(RELEASE.replace("!cancelled() && ", ""))
        self.assertIn("publish: its if lacks !cancelled()", found)
        found = check.release_problems(RELEASE.replace(" && needs.build-unix.result != 'failure'", ""))
        self.assertIn("publish: its if lacks needs.build-unix.result != 'failure'", found)

    def test_release_without_unix_legs(self):
        text = RELEASE.replace("  build-unix:\n", "  other:\n")
        self.assertIn("no build-unix job", check.release_problems(text))

    def test_release_with_a_piped_listing(self):
        piped = RELEASE.replace('tar -tzf "dist/$name" > stage.list', 'tar -tzf "dist/$name" | grep -q x')
        self.assertTrue(any("piped into grep -q" in p for p in check.release_problems(piped)))

    def test_release_publish_not_waiting_for_the_unix_legs(self):
        found = check.release_problems(RELEASE.replace("needs: [check, build, smoke, build-unix]", "needs: [check, build, smoke]"))
        self.assertIn("publish: it does not wait for build-unix (needs)", found)

    def test_release_publish_without_a_green_windows_build(self):
        found = check.release_problems(RELEASE.replace("needs.build.result == 'success' && ", ""))
        self.assertIn("publish: its if lacks needs.build.result == 'success'", found)

    def test_release_that_offers_an_installer_nobody_tried(self):
        found = check.release_problems(RELEASE.replace("needs.smoke.result == 'success' && ", ""))
        self.assertEqual(found, ["publish: its if lacks needs.smoke.result == 'success'"])
        found = check.release_problems(RELEASE.replace("[check, build, smoke, build-unix]", "[check, build, build-unix]"))
        self.assertEqual(found, ["publish: it does not wait for smoke (needs)"])
        nothing = "smoke: nothing installs the archive (scripts/test-install.ps1 ... -Version ...)"
        for line in ("true", "# scripts/test-install.ps1 x -Version y", 'pwsh -File scripts/test-install.ps1 "$file"'):
            text = RELEASE.replace('node tools/run-with-temp.mjs -- pwsh -NoProfile -File scripts/test-install.ps1 '
                                   '"$file" -Version "$VERSION"', line)
            self.assertEqual(check.release_problems(text), [nothing], line)
        found = check.release_problems(RELEASE.replace("    needs: [check, build]\n", "    needs: [check, build]\n"
                                                       "    continue-on-error: true\n"))
        self.assertEqual(found, ["smoke: continue-on-error hides a broken installer from publish"])

    def test_release_that_packs_another_way_than_the_ci(self):
        found = check.release_problems(RELEASE.replace("tools/pack-windows.sh", "tools/other.sh"))
        self.assertEqual(len(found), 1)
        self.assertIn("not packed by tools/pack-windows.sh", found[0])

    def test_the_archive_script_packs_the_notices(self):
        text = (HERE / "pack-windows.sh").read_text(encoding="utf-8")
        self.assertIn("cp LICENSE stage/", text)
        self.assertEqual(check.license_problems(text), [])
        bare = text.replace("cp ui/node_modules/appkit-ui/THIRD_PARTY_NOTICES.md stage/\n", "")
        self.assertEqual(len(check.license_problems(bare)), 1)

    def test_release_publish_joined_with_or(self):
        found = check.release_problems(RELEASE.replace("!cancelled() && needs.check", "!cancelled() || needs.check"))
        self.assertIn("publish: its if joins with || (every guard must hold)", found)

    def test_release_without_the_linux_file_check(self):
        text = RELEASE.replace('          test -f "dist/tasks-hub-${VERSION}-x86_64-unknown-linux-gnu.tar.gz" || exit 1\n', "")
        self.assertIn("publish: no test -f requires the Linux file", check.release_problems(text))

    def test_release_with_an_experimental_linux_leg(self):
        text = RELEASE.replace("triple: x86_64-unknown-linux-gnu\n            experimental: false",
                               "triple: x86_64-unknown-linux-gnu\n            experimental: true")
        self.assertIn("build-unix: the linux leg is not experimental: false", check.release_problems(text))

    def test_release_with_an_experimental_macos_leg(self):
        text = RELEASE.replace("triple: aarch64-apple-darwin\n            experimental: false",
                               "triple: aarch64-apple-darwin\n            experimental: true")
        self.assertIn("build-unix: the macos leg is not experimental: false", check.release_problems(text))

    def test_release_without_the_macos_file_check(self):
        text = RELEASE.replace('          test -f "dist/tasks-hub-${VERSION}-aarch64-apple-darwin.tar.gz" || exit 1\n', "")
        self.assertIn("publish: no test -f requires the macOS file", check.release_problems(text))

    def test_release_that_counts_its_files(self):
        text = RELEASE.replace("expect: 3", "expect: ${{ steps.files.outputs.count }}")
        self.assertIn("publish: expect is not fixed at 3 (Windows, Linux and macOS are all required)",
                      check.release_problems(text))


class CheckRollingRequiredLegs(unittest.TestCase):
    def test_rolling_without_the_windows_file_check(self):
        text = GOOD.replace("          test -f dist/tasks-hub-windows-x86_64.exe\n", "")
        self.assertIn("publish: no test -f requires the Windows file", check.problems(text))

    def test_rolling_with_an_experimental_linux_leg(self):
        text = GOOD.replace("runs-on: ubuntu-22.04\n            experimental: false",
                            "runs-on: ubuntu-22.04\n            experimental: true")
        self.assertIn("build: the linux leg is not experimental: false", check.problems(text))

    def test_rolling_with_an_experimental_macos_leg(self):
        text = GOOD.replace("- name: macos\n            experimental: false", "- name: macos\n            experimental: true")
        self.assertIn("build: the macos leg is not experimental: false", check.problems(text))

    def test_rolling_that_does_not_decide_about_a_missing_mac(self):
        for gone, problem in (
            ("        id: files\n", "publish: no step has the id files"),
            ("          MACOS: ${{ needs.wait.outputs.optional }}\n", "publish: the step files does not hear what wait said"),
            ('            --notes-out rolling-notes.md >> "$GITHUB_OUTPUT"\n', "publish: tools/rolling-files.py does not decide what goes up"),
            ("          keep: ${{ steps.files.outputs.keep }}\n", "publish: the macOS file of the earlier build is not kept"),
            ("          notes-file: rolling-notes.md\n", "publish: the page does not get the words of the step files"),
        ):
            self.assertIn(gone, GOOD)
            self.assertIn(problem, check.problems(GOOD.replace(gone, "")), problem)

    def test_rolling_that_counts_its_files(self):
        text = GOOD.replace("          expect: ${{ steps.files.outputs.expect }}", "          expect: 2")
        self.assertIn("publish: expect is not the number of the step files", check.problems(text))

    def test_a_hub_that_cannot_know_the_shell_it_installs(self):
        shell = "cargo build --release --locked -p tasks-app"
        hub = "cargo build --release --locked -p tasks-hub"
        swapped = GOOD.replace(shell, "@").replace(hub, shell).replace("@", hub)
        self.assertIn("build: the hub is built before it can know the SHA-256 of the shell", check.problems(swapped))
        for gone in (shell, hub, 'echo "TASKS_DESKTOP_SHELL_SHA256='):
            self.assertIn("build: the shell, the hub or TASKS_DESKTOP_SHELL_SHA256 for the hub is missing",
                          check.problems(GOOD.replace(gone, "true")))

    def test_rolling_that_forgets_the_shell(self):
        gone = "          test -s dist/tasks-app-windows-x86_64.exe\n"
        self.assertIn(gone, GOOD)
        self.assertIn("publish: no test -s requires the shell of Windows", check.problems(GOOD.replace(gone, "")))


class CheckMain(unittest.TestCase):
    def test_a_name_ending_in_release_yml_gets_the_rolling_rules(self):
        import io, contextlib, tempfile, pathlib as p
        with tempfile.TemporaryDirectory() as folder:
            path = p.Path(folder) / "prerelease.yml"
            path.write_text(GOOD, encoding="utf-8")
            argv = check.sys.argv
            check.sys.argv = ["x", str(path)]
            try:
                with contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(check.main(), 0)
            finally:
                check.sys.argv = argv

    def test_an_unreadable_path_does_not_hide_the_others(self):
        import io, contextlib, tempfile, pathlib as p
        with tempfile.TemporaryDirectory() as folder:
            bad = p.Path(folder) / "rolling.yml"
            bad.write_text(GOOD.replace("needs: [prepare, wait]", "needs: [prepare]"), encoding="utf-8")
            argv = check.sys.argv
            check.sys.argv = ["x", str(p.Path(folder) / "missing.yml"), str(bad)]
            out = io.StringIO()
            try:
                with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(check.main(), 2)
            finally:
                check.sys.argv = argv
            self.assertIn("need [prepare, wait]", out.getvalue())


if __name__ == "__main__":
    unittest.main()
