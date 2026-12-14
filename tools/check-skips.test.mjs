// Tests of tools/check-skips.mjs, and that the workflows skip tests only through it:  node --test "tools/*.test.mjs"
//
// The macOS job leaves known-red tests out with `--exact --skip <name>`. With --exact a name that is not the full name
// of a test skips nothing (the bare names after the tests of hub-testkit became modules of tests/it), so each step
// lists the tests of its cargo call and check-skips.mjs compares the names of SKIPS with that list.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { missing, testsOf } from "./check-skips-lib.mjs";

const script = fileURLToPath(new URL("./check-skips.mjs", import.meta.url));
const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

// The form of `cargo test -- --list`: one block per program, `<name>: test`, a count, doc tests with spaces.
const LIST = [
  "events::a_client_can_ask_for_a_scan: test",
  "events::scan::nested: test",
  "main_level: test",
  "",
  "3 tests, 0 benchmarks",
  "install_fails: test",
  "bench_it: benchmark",
  "",
  "1 test, 1 benchmark",
  "crates/tasks-hub/src/lib.rs - parse (line 12): test",
  "",
].join("\r\n");

const run = (args, input) => spawnSync(process.execPath, [script, ...args], { input, encoding: "utf8" });

test("check-skips: the full names of the tests, benches and counts left out", () => {
  assert.deepEqual(
    [...testsOf(LIST)],
    [
      "events::a_client_can_ask_for_a_scan",
      "events::scan::nested",
      "main_level",
      "install_fails",
      "crates/tasks-hub/src/lib.rs - parse (line 12)",
    ],
  );
});

test("check-skips: a name counts only as the full name of a test", () => {
  assert.deepEqual(missing(LIST, ["events::a_client_can_ask_for_a_scan", "install_fails"]), []);
  // the bare name of a module's test, a test of a nested mod by its file's module, a bench, a part of a name
  assert.deepEqual(missing(LIST, ["a_client_can_ask_for_a_scan", "events::nested", "bench_it", "events::"]), [
    "a_client_can_ask_for_a_scan",
    "events::nested",
    "bench_it",
    "events::",
  ]);
});

test("check-skips: exit 0 when all are tests, 1 with the names that are none", () => {
  assert.equal(run(["main_level", "events::scan::nested"], LIST).status, 0);
  const red = run(["main_level", "a_client_can_ask_for_a_scan"], LIST);
  assert.equal(red.status, 1);
  assert.match(red.stderr, /^ {2}a_client_can_ask_for_a_scan$/m);
  assert.doesNotMatch(red.stderr, /main_level/);
});

test("check-skips: exit 2 without a name or without a list", () => {
  assert.equal(run([], LIST).status, 2);
  assert.equal(run(["main_level"], "").status, 2);
  assert.equal(run(["main_level"], "error: could not compile `hub-testkit`\n").status, 2);
});

test("check-skips: the command runs however it was started (no check that could leave it out and exit 0)", () => {
  // Loaded by import with no script path in argv: a guard on process.argv[1] would skip main and pass with exit 0.
  const imported = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(script).href)})`],
    { input: LIST, encoding: "utf8" },
  );
  assert.equal(imported.status, 2, "no name given must be exit 2");
  assert.match(imported.stderr, /no name given/);
});

// Every --exact of a workflow is a step that names its tests once in SKIPS (one a line), holds them to the list of its
// cargo call and makes the --skips from them; a --skip with a name of its own is checked by nothing.
function skipForm(yaml) {
  const code = yaml
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
  const count = (re) => [...code.matchAll(re)].length;
  return {
    exact: count(/--exact\b/g),
    skips: count(/^\s+SKIPS: \|$/gm),
    read: count(/done <<< "\$SKIPS"$/gm),
    checked: count(/-- --list \| node tools\/check-skips\.mjs "\$\{names\[@\]\}"$/gm),
    ownSkips: code.match(/--skip (?!"\$name")\S+/g) ?? [],
  };
}

test("workflows: every --exact step checks its SKIPS against the list and skips only from SKIPS", () => {
  const dir = root(".github/workflows");
  let exact = 0;
  for (const file of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
    const form = skipForm(readFileSync(`${dir}/${file}`, "utf8"));
    exact += form.exact;
    const n = form.exact;
    assert.deepEqual(form, { exact: n, skips: n, read: n, checked: n, ownSkips: [] }, file);
  }
  assert.ok(exact > 0, "no workflow has --exact any more; drop this test and tools/check-skips*.mjs");
});

test("workflows: the form check sees a --skip of its own and an --exact step without the check", () => {
  const good = [
    "          SKIPS: |",
    "            a::b",
    '          names=(); while IFS= read -r name; do if [ -n "$name" ]; then names+=("$name"); fi; done <<< "$SKIPS"',
    '          "${cargo[@]}" -- --list | node tools/check-skips.mjs "${names[@]}"',
    '          "${cargo[@]}" -- --exact "${skips[@]}"',
  ].join("\n");
  assert.deepEqual(skipForm(good), { exact: 1, skips: 1, read: 1, checked: 1, ownSkips: [] });
  assert.deepEqual(skipForm("        run: cargo test -- --exact --skip foo").ownSkips, ["--skip foo"]);
  assert.equal(skipForm("        run: cargo test -- --exact --skip foo").checked, 0);
});
