#!/usr/bin/env node
// Fail when a test that a CI step leaves out with `--exact --skip <name>` is not a test of the programs it runs.
//
//     cargo test <args> -- --list | node tools/check-skips.mjs NAME...
//
// With --exact a name that is not the full name of a test skips nothing, and the test it meant runs again: when the
// integration tests of hub-testkit became modules of one program (tests/it), their names became `<module>::<test>`
// and the old bare names skipped nothing. So the step lists the tests of the same cargo call first and this compares
// each NAME with that list, exactly as libtest does; the names then go to `--skip` from the same variable.
//
// Exit 0: every NAME is a test. Exit 1: the names that are none are listed. Exit 2: no NAME, or stdin holds no test
// (the cargo call failed or `--list` changed its form; a check that sees no list must not pass).

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The full names of the tests in the output of `cargo test -- --list` (lines `<name>: test`; benches do not count). */
export function testsOf(list) {
  const names = new Set();
  for (const line of list.replace(/\r\n/g, "\n").split("\n")) {
    const m = line.match(/^(.+): test$/);
    if (m) names.add(m[1]);
  }
  return names;
}

/** The NAMEs that are no test of the list, in their order. */
export function missing(list, names) {
  const tests = testsOf(list);
  return names.filter((name) => !tests.has(name));
}

function main(args) {
  if (args.length === 0) {
    console.error("check-skips: no name given (usage: cargo test … -- --list | node tools/check-skips.mjs NAME...)");
    return 2;
  }
  const list = readFileSync(0, "utf8");
  if (testsOf(list).size === 0) {
    console.error("check-skips: stdin lists no test; is it the output of `cargo test … -- --list`?");
    return 2;
  }
  const absent = missing(list, args);
  if (absent.length > 0) {
    console.error("check-skips: these names are the full name of no test, so --exact --skip leaves them in:");
    for (const name of absent) console.error(`  ${name}`);
    return 1;
  }
  console.log(`check-skips: ${args.length} skipped name(s), each a test of the list`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
