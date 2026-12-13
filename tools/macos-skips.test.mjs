// The tests that .github/workflows/macos.yml leaves out on macOS:  node --test "tools/*.test.mjs"
//
// The job runs the tests with `--exact --skip <name>`. With --exact a name that is not the full path of a test skips
// nothing, and the test it meant runs again: the integration tests of hub-testkit became modules of one program
// (tests/it), so their names became `<module>::<test>` and the old bare names skipped nothing. Each name of the step
// test_testkit must therefore be `<module>::<test>` of a test in crates/hub-testkit/tests/it/<module>.rs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const macos = readFileSync(root(".github/workflows/macos.yml"), "utf8").replace(/\r\n/g, "\n");

test("macos: every skipped test of hub-testkit names a test of tests/it by its full path", () => {
  const start = macos.indexOf("- id: test_testkit");
  assert.ok(start >= 0, "no step test_testkit");
  const rest = macos.slice(start + 1);
  const end = rest.search(/\n {6}- /);
  const step = end < 0 ? rest : rest.slice(0, end);
  const names = [...step.matchAll(/--skip (\S+)/g)].map((m) => m[1]);
  assert.ok(names.length > 0, "the step skips nothing; drop this test when the last --skip goes");
  for (const name of names) {
    const [module, fn, ...more] = name.split("::");
    assert.ok(fn && more.length === 0, `${name}: not <module>::<test>`);
    const file = root(`crates/hub-testkit/tests/it/${module}.rs`);
    assert.ok(existsSync(file), `${name}: no module ${module} in tests/it`);
    assert.match(readFileSync(file, "utf8"), new RegExp(`\\bfn ${fn}\\b`), `${name}: no test ${fn} in ${module}.rs`);
  }
});
