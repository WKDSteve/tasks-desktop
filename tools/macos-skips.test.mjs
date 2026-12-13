// The tests that .github/workflows/macos.yml leaves out on macOS:  node --test "tools/*.test.mjs"
//
// The job runs the tests with `--exact --skip <name>`. With --exact a name that is not the full path of a test skips
// nothing, and the test it meant runs again: the integration tests of hub-testkit became modules of one program
// (tests/it), so their names became `<module>::<test>` and the old bare names skipped nothing. Each name of a step with
// --exact must therefore be the full path of a test in one of the crates the step tests: `<module>::<test>` of
// crates/<crate>/tests/it/<module>.rs, or a bare `<test>` of a program of its own, crates/<crate>/tests/<file>.rs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

// The steps of a workflow that run with --exact: id, the crates they test and the names they skip. Comment lines do
// not count, so a `--skip` in a comment next to a step is no name.
export function exactSteps(yaml, allCrates) {
  const lines = yaml.replace(/\r\n/g, "\n").split("\n").filter((line) => !/^\s*#/.test(line));
  const steps = [];
  let current = null;
  for (const line of lines) {
    const begins = /^ {6}- /.test(line);
    if (begins || /^ {0,5}\S/.test(line)) {
      if (current) steps.push(current);
      current = begins ? { lines: [] } : null;
    }
    if (current) current.lines.push(line);
  }
  if (current) steps.push(current);
  return steps
    .map(({ lines }) => lines.join("\n"))
    .filter((text) => /--exact\b/.test(text))
    .map((text) => {
      const id = text.match(/\bid: (\S+)/)?.[1] ?? "(no id)";
      const only = [...text.matchAll(/(?:^|\s)-p (\S+)/g)].map((m) => m[1]);
      const excluded = [...text.matchAll(/--exclude (\S+)/g)].map((m) => m[1]);
      const crates = only.length > 0 ? only : allCrates.filter((c) => !excluded.includes(c));
      const names = [...text.matchAll(/--skip (\S+)/g)].map((m) => m[1]);
      return { id, crates, names };
    });
}

// Where a skipped name finds its test; `files` maps a path below crates/ to its text. Null when no test has that path.
export function testOf(name, crates, files) {
  const parts = name.split("::");
  if (parts.length > 2) return null;
  const fn = new RegExp(`\\bfn ${parts.at(-1)}\\b`);
  const candidates = crates.flatMap((crate) =>
    parts.length === 2
      ? [`${crate}/tests/it/${parts[0]}.rs`]
      : Object.keys(files).filter((path) => new RegExp(`^${crate}/tests/[^/]+\\.rs$`).test(path)),
  );
  return candidates.find((path) => files[path] !== undefined && fn.test(files[path])) ?? null;
}

function testFiles(crates) {
  const files = {};
  for (const crate of crates) {
    for (const dir of [`${crate}/tests`, `${crate}/tests/it`]) {
      let entries = [];
      try {
        entries = readdirSync(root(`crates/${dir}`), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.isFile() && entry.name.endsWith(".rs")) {
          files[`${dir}/${entry.name}`] = readFileSync(root(`crates/${dir}/${entry.name}`), "utf8");
        }
      }
    }
  }
  return files;
}

test("macos: every skipped test names a test of the crates of its step by its full path", () => {
  const crates = readdirSync(root("crates"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  const files = testFiles(crates);
  const steps = exactSteps(readFileSync(root(".github/workflows/macos.yml"), "utf8"), crates);
  assert.deepEqual(steps.map((s) => s.id).sort(), ["test_testkit", "test_workspace"]);
  for (const { id, crates: tested, names } of steps) {
    assert.ok(names.length > 0, `${id} skips nothing; drop its --exact`);
    for (const name of names) {
      assert.ok(testOf(name, tested, files), `${id}: ${name} is the full path of no test of ${tested.join(", ")}`);
    }
  }
});

test("macos skips: a bare name does not find a test that became a module of tests/it", () => {
  const files = { "a/tests/it/cli.rs": "fn install_works() {}", "a/tests/it/main.rs": "mod cli;" };
  assert.equal(testOf("install_works", ["a"], files), null);
  assert.equal(testOf("cli::install_works", ["a"], files), "a/tests/it/cli.rs");
  assert.equal(testOf("cli::install_works", ["b"], files), null);
});

test("macos skips: a bare name finds a test of a program of its own", () => {
  const files = { "a/tests/cli.rs": "fn install_works() {}" };
  assert.equal(testOf("install_works", ["a"], files), "a/tests/cli.rs");
  assert.equal(testOf("cli::install_works", ["a"], files), null);
});

test("macos skips: steps with --exact, their crates, and no names from comments", () => {
  const yaml = [
    "jobs:",
    "  mac:",
    "    steps:",
    "      - id: one",
    "        run: >-",
    "          cargo test --workspace --exclude b --",
    "          --exact",
    "          --skip x",
    "      # its --skip goes when the bug is fixed",
    "      - id: two",
    "        run: cargo test -p b -- --exact --skip m::y",
    "      - id: three",
    "        run: cargo test --skip z",
  ].join("\n");
  assert.deepEqual(exactSteps(yaml, ["a", "b", "c"]), [
    { id: "one", crates: ["a", "c"], names: ["x"] },
    { id: "two", crates: ["b"], names: ["m::y"] },
  ]);
});
