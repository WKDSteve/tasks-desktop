// The functions of tools/check-skips.mjs, apart from its command line: the tests import them from here, and the
// command runs its main whenever it is started, with no check of how it was named (a check that may not run at all
// would pass a step that checked nothing).

import { readFileSync } from "node:fs";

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

/** The command: NAMEs from `args`, the list from stdin (`readList`); returns the exit code. */
export function main(args, readList = () => readFileSync(0, "utf8")) {
  if (args.length === 0) {
    console.error("check-skips: no name given (usage: cargo test … -- --list | node tools/check-skips.mjs NAME...)");
    return 2;
  }
  const list = readList();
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
