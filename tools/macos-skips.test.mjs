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
      const args = cargoTestArgs(text);
      const only = valuesOf(args, "-p", "--package");
      const excluded = valuesOf(args, null, "--exclude");
      const crates = args === null ? [] : only.length > 0 ? only : allCrates.filter((c) => !excluded.includes(c));
      const names = [...text.matchAll(/--skip (\S+)/g)].map((m) => m[1]);
      return { id, crates, names };
    });
}

// The arguments of the `cargo test` call of a step, up to its ` -- ` (the rest goes to the test program); null when the
// step has none. Only these name the crates: a `mkdir -p` elsewhere in the step is no crate.
export function cargoTestArgs(text) {
  const words = text.split(/\s+/);
  const start = words.findIndex((w, i) => w === "cargo" && words[i + 1] === "test");
  if (start < 0) return null;
  const end = words.indexOf("--", start);
  return words.slice(start + 2, end < 0 ? undefined : end);
}

// The values of an option in cargo's forms: `-p x`, `--package x`, `--package=x`.
function valuesOf(args, short, long) {
  const values = [];
  for (const [i, arg] of (args ?? []).entries()) {
    if ((arg === short || arg === long) && i + 1 < args.length) values.push(args[i + 1]);
    else if (arg.startsWith(`${long}=`)) values.push(arg.slice(long.length + 1));
  }
  return values;
}

// Whether `text` has `fn <name>` as a test at the top level of the file: at the start of a line (rustfmt indents
// everything inside a `mod { }`, whose tests have a longer path) and with a test attribute in the lines right above it.
// A helper fn or a test of a nested module is no test that `--exact --skip <module>::<name>` reaches.
export function hasTopLevelTest(text, name) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  for (const [i, line] of lines.entries()) {
    if (!new RegExp(`^(?:pub(?:\\([^)]*\\))? )?(?:async )?fn ${name}\\b`).test(line)) continue;
    let j = i - 1;
    while (j >= 0 && lines[j].trim() !== "" && !lines[j].startsWith("}")) {
      if (/#\[(?:[\w:]+::)?test\b/.test(lines[j])) return true;
      j -= 1;
    }
  }
  return false;
}

// Where a skipped name finds its test; `files` maps a path below crates/ to its text. Null when no test has that path.
export function testOf(name, crates, files) {
  const parts = name.split("::");
  if (parts.length > 2) return null;
  const candidates = crates.flatMap((crate) =>
    parts.length === 2
      ? [`${crate}/tests/it/${parts[0]}.rs`]
      : Object.keys(files).filter((path) => new RegExp(`^${crate}/tests/[^/]+\\.rs$`).test(path)),
  );
  return candidates.find((path) => files[path] !== undefined && hasTopLevelTest(files[path], parts.at(-1))) ?? null;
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
  const files = { "a/tests/it/cli.rs": "#[test]\nfn install_works() {}", "a/tests/it/main.rs": "mod cli;" };
  assert.equal(testOf("install_works", ["a"], files), null);
  assert.equal(testOf("cli::install_works", ["a"], files), "a/tests/it/cli.rs");
  assert.equal(testOf("cli::install_works", ["b"], files), null);
});

test("macos skips: a bare name finds a test of a program of its own", () => {
  const files = { "a/tests/cli.rs": "#[test]\nfn install_works() {}" };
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

test("macos skips: only a test at the top level of its file counts", () => {
  const nested = "mod scan {\n    #[tokio::test]\n    async fn a_scan() {}\n}\n";
  const helper = "fn a_scan() {}\n";
  const top = "use x;\n\n/// What it holds.\n#[tokio::test(flavor = \"multi_thread\")]\nasync fn a_scan() {}\n";
  assert.equal(testOf("events::a_scan", ["a"], { "a/tests/it/events.rs": nested }), null);
  assert.equal(testOf("events::a_scan", ["a"], { "a/tests/it/events.rs": helper }), null);
  assert.equal(testOf("events::a_scan", ["a"], { "a/tests/it/events.rs": top }), "a/tests/it/events.rs");
});

test("macos skips: the crates come from the cargo test call alone", () => {
  const step = (run) => ["      - id: s", `        run: ${run}`].join("\n");
  const crates = (run) => exactSteps(step(run), ["a", "b", "c"])[0].crates;
  assert.deepEqual(crates('mkdir -p "$dir" && cargo test --workspace -- --exact --skip x'), ["a", "b", "c"]);
  assert.deepEqual(crates("cargo test --package b -- --exact --skip x"), ["b"]);
  assert.deepEqual(crates("cargo test --package=b --locked -- --exact --skip x"), ["b"]);
  assert.deepEqual(crates("cargo test --workspace --exclude=a -- --exact --skip x -p c"), ["b", "c"]);
  assert.deepEqual(crates("cargo nextest run -- --exact --skip x"), []);
});
