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

import { main } from "./check-skips-lib.mjs";

// The functions are in check-skips-lib.mjs; this file is only the command and always runs it.
process.exitCode = main(process.argv.slice(2));
