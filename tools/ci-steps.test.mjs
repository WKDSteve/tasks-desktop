// Tests of the step conditions in .github/workflows/ci.yml:  node --test "tools/*.test.mjs"
//
// A red step skips every later step of its job unless that step says otherwise. In the job rust the Rust tests came
// after the web steps, so a red web step hid a stale test of hub-testkit for several runs (run 45029064794). These hold
// the workflow to the rule: the checks of a job do not wait for unrelated checks before them, and the checks that read
// what the tests left run only after the tests ran through.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ci = readFileSync(fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)), "utf8").replace(/\r\n/g, "\n");

/** The steps of a job as text blocks, without comment lines. */
function steps(job) {
  const start = ci.indexOf(`\n  ${job}:\n`);
  assert.ok(start >= 0, `no job ${job}`);
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  const body = next < 0 ? rest : rest.slice(0, next + 1);
  const lines = body.split("\n").filter((l) => !/^\s*#/.test(l));
  const out = [];
  for (const line of lines) {
    if (line.startsWith("      - ")) out.push(line);
    else if (out.length && line.startsWith("        ")) out[out.length - 1] += `\n${line}`;
  }
  return out;
}

const condition = (step) => (step.match(/^ {6}- if: (.*)$|^ {8}if: (.*)$/m) ?? []).slice(1).find(Boolean) ?? "";
const find = (list, text) => {
  const i = list.findIndex((s) => s.includes(text));
  assert.ok(i >= 0, `no step with ${text}`);
  return i;
};

const NEEDS_HUB = ["steps.engine.outcome == 'success'", "steps.ui_build.outcome == 'success'", "steps.mobile.outcome == 'success'"];

test("rust: the web variant is not a step of it (job web), so a red web step cannot hide the Rust tests", () => {
  for (const text of ["pnpm web:e2e", "pnpm web:test", "playwright install"]) {
    assert.ok(!steps("rust").some((s) => s.includes(text)), `rust still runs ${text}`);
  }
  const list = steps("web");
  for (const text of ["pnpm web:test", "pnpm web:e2e", "playwright install firefox webkit"]) find(list, text);
  const install = find(list, "pnpm install --frozen-lockfile");
  for (const step of list.slice(install + 1)) assert.match(condition(step), /!cancelled\(\)/, `web step without !cancelled():\n${step}`);
});

test("web: its steps wait for what they need (the engine, Neovim, the packages) and not for each other", () => {
  const list = steps("web");
  const compare = condition(list[find(list, "pnpm web:test")]);
  for (const need of ["steps.install.outcome == 'success'", "steps.nvim.outcome == 'success'"]) assert.ok(compare.includes(need), `web:test does not wait for ${need}`);
  assert.ok(condition(list[find(list, "pnpm web:e2e")]).includes("steps.install.outcome == 'success'"));
  for (const [id, text] of [["engine", "Fetch the pinned engine"], ["nvim", "Neovim of tools/nvim.lock"], ["install", "Install the packages"]]) {
    assert.match(list[find(list, text)], new RegExp(`\\n {8}id: ${id}\\n`), `${text} has no id ${id}`);
  }
});

test("rust: the builds the Rust tests need do not wait for the checks before them", () => {
  const list = steps("rust");
  for (const text of ["Build the interface", "Build the phone page"]) {
    const step = condition(list[find(list, text)]);
    assert.match(step, /!cancelled\(\)/, `${text} waits for the checks before it`);
    assert.ok(step.includes("steps.engine.outcome == 'success'"), `${text} does not wait for the engine`);
  }
});

test("rust: what builds the hub waits for the engine, the interface and the phone page", () => {
  const list = steps("rust");
  for (const text of ["cargo clippy", "cargo test --workspace", "-p hub-testkit", "--test window_program", "Temp dir of this job"]) {
    const step = list[find(list, text)];
    for (const need of NEEDS_HUB) assert.ok(condition(step).includes(need), `${text} does not wait for ${need}`);
  }
  for (const [id, text] of [["engine", "Fetch the pinned engine"], ["ui_build", "Build the interface"], ["mobile", "Build the phone page"]]) {
    assert.match(list[find(list, text)], new RegExp(`\\n {8}id: ${id}\\n`), `${text} has no id ${id}`);
  }
});

test("rust: the temp dir is counted only after all tests ran through", () => {
  const list = steps("rust");
  const check = condition(list[find(list, "check-temp-leftovers.mjs")]);
  for (const id of ["job_temp", "test_workspace", "test_testkit", "window_program"]) {
    assert.ok(check.includes(`steps.${id}.outcome == 'success'`), `the count does not wait for ${id}`);
  }
});

// The 10 GB of the repository's cache (2027-01-02: 12 GB, six copies of the shell's target): GitHub then dropped the
// publication dates of the lock-age step, and every run asked crates.io for all of them again.
test("cache: only main saves the big cache of the shell", () => {
  assert.match(jobText("shell"), /prefix-key: v1-shell\n(?: *#[^\n]*\n)* *save-if: \$\{\{ github\.ref == 'refs\/heads\/main' \}\}\n/);
});

test("cache: main keeps the lock-age dates when it takes hygiene over", () => {
  assert.equal(jobIf("lock-age-dates"), "${{ github.ref == 'refs/heads/main' && fromJSON(needs.plan.outputs.results).hygiene == 'reuse' }}");
  assert.match(jobText("lock-age-dates"), /uses: WKDSteve\/appkit\/ci-kit\/lock-age@[0-9a-f]{40} /);
  assert.match(jobText("lock-age-dates"), /\n {4}continue-on-error: true\n/, "the dates must not turn a green run of main red");
});

test("ui and hygiene: the checks do not wait for each other", () => {
  const ui = steps("ui");
  const install = find(ui, "pnpm install --frozen-lockfile");
  for (const step of ui.slice(install + 1)) assert.match(condition(step), /!cancelled\(\)/, `ui step without !cancelled():\n${step}`);
  assert.ok(condition(ui[find(ui, "check-bundle-size.py")]).includes("steps.build.outcome == 'success'"), "the budget does not wait for the build");
  for (const step of steps("hygiene").filter((s) => /\brun: /.test(s))) {
    assert.match(condition(step), /!cancelled\(\)/, `hygiene step without !cancelled():\n${step}`);
  }
});

// The plan of the run (job plan, appkit ci-kit/plan over `testing ci reuse`): which jobs a push needs. A job that is left
// out must be visible as skipped and must have been green before for the same paths; the paths of the jobs are named
// once, in .github/ci-plan.txt (format: ci-kit/ci_plan.py of appkit).

const planFile = readFileSync(fileURLToPath(new URL("../.github/ci-plan.txt", import.meta.url)), "utf8").replace(/\r\n/g, "\n");

/** The plan file as job -> {parts, paths}, the groups (`@name`) expanded, as ci_plan.py reads it. */
function planJobs() {
  const groups = new Map();
  const jobs = new Map();
  const list = (value) => value.split(",").map((p) => p.trim()).filter(Boolean);
  const expand = (paths) => paths.flatMap((p) => (p.startsWith("@") ? expand(groups.get(p.slice(1)) ?? assert.fail(`no group ${p}`)) : [p]));
  for (const raw of planFile.split("\n")) {
    const line = raw.split("#")[0].trim();
    let m;
    if (!line || /^[\w-]+\s*:/.test(line)) continue;
    if ((m = line.match(/^@([\w-]+)\s*=(.*)$/))) groups.set(m[1], list(m[2]));
    else if ((m = line.match(/^([\w-]+)(?:\s+x(\d+))?\s*=(.*)$/))) jobs.set(m[1], { parts: Number(m[2] ?? 0), paths: expand(list(m[3])) });
    else assert.fail(`not a line of the plan file: ${line}`);
  }
  return jobs;
}

/** The text of one job, up to the next job. */
function jobText(job) {
  const start = ci.indexOf(`\n  ${job}:\n`);
  assert.ok(start >= 0, `no job ${job}`);
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}
const jobIf = (job) => (jobText(job).match(/^ {4}if: (.*)$/m) ?? [])[1] ?? "";

const KIT_PLAN = /uses: WKDSteve\/appkit\/ci-kit\/plan@[0-9a-f]{40} # v\d+\.\d+\.\d+\n/;

test("plan: every job but plan waits for plan and is left out only when plan says reuse (or no part runs)", () => {
  assert.match(jobText("plan"), KIT_PLAN, "plan is not the job of the kit (ci-kit/plan on a commit)");
  for (const job of ["hygiene", "ui", "rust", "web"]) {
    assert.match(jobText(job), /^ {4}needs: plan$/m, `${job} does not need plan`);
    assert.ok(jobIf(job).includes(`fromJSON(needs.plan.outputs.results).${job} != 'reuse'`), `${job} is not left out by plan's output`);
  }
  // browser is `reuse` only when every part is; hub builds the binary for the parts that run.
  for (const job of ["hub", "browser"]) {
    assert.match(jobText(job), /^ {4}needs: (plan|\[plan, hub\])$/m, `${job} does not need plan`);
    assert.ok(jobIf(job).includes("fromJSON(needs.plan.outputs.results).browser != 'reuse'"), `${job} is not left out when no part runs`);
  }
  // `parts` is one JSON object; its member is the list itself (a second fromJSON drops the job silently, run 46311624033)
  assert.match(jobText("browser"), /part: \$\{\{ fromJSON\(needs\.plan\.outputs\.parts\)\.browser \}\}/, "the parts are not plan's");
  assert.doesNotMatch(ci, /fromJSON\(fromJSON\(/, "fromJSON over a member of parts, which is a list already");
});

test("plan: the paths are named once, in the plan file, never as a filter per job or per trigger", () => {
  assert.doesNotMatch(ci, /^\s*paths(-ignore)?:/m, "a paths filter in ci.yml (the paths belong in .github/ci-plan.txt)");
  const jobs = planJobs();
  for (const key of ["ui", "rust", "web", "hygiene", "browser"]) assert.ok(jobs.has(key), `the plan file names no paths of ${key}`);
  // hygiene runs for every new tree: an empty path list.
  assert.deepEqual(jobs.get("hygiene").paths, []);
  // the kit names the parts `browser (n/4)`, which is the name of the job in the run that testing ci reuse looks up
  assert.equal(jobs.get("browser").parts, 4);
  assert.match(jobText("browser"), /name: browser \(\$\{\{ matrix\.part \}\}\/4\)/);
  assert.match(jobText("browser"), /E2E_SHARD: \$\{\{ matrix\.part \}\}\/4/);
});

test("plan: what changes every job is in every path list, and plan reads what a part needs", () => {
  const jobs = planJobs();
  // `.gitattributes` decides how every file is checked out (line endings): a change of it reaches every job.
  const common = ["tools", ".github", ".gitattributes", "engine.lock", "mobile.lock", "Cargo.toml", "Cargo.lock", "ui/package.json", "ui/pnpm-lock.yaml"];
  for (const key of ["ui", "rust", "web", "browser"]) {
    for (const need of common) assert.ok(jobs.get(key).paths.includes(need), `${need} is not in the paths of ${key}`);
  }
  assert.ok(jobs.get("ui").paths.includes("ui"));
  for (const need of ["crates", "ui", "scripts", "assets", "e2e"]) assert.ok(jobs.get("browser").paths.includes(need), `browser does not read ${need}`);
  // web reads ui/ and nothing of the crates; rust reads of ui/ only what its tests name (the words of the sorts, the
  // data classes of the web page), so a change of ui/src alone leaves rust out and a change of the crates leaves web out.
  assert.ok(jobs.get("web").paths.includes("ui") && !jobs.get("web").paths.includes("crates"));
  const rust = jobs.get("rust").paths;
  assert.ok(!rust.includes("ui"), "rust takes all of ui/ again");
  for (const need of ["crates", "ui/web", "ui/src/web", "ui/src/lib/sort.ts"]) assert.ok(rust.includes(need), `rust does not read ${need}`);
  // no output of plan is `reuse` when the plan failed: every consumer compares with `!= 'reuse'`, never `== 'run'`
  assert.doesNotMatch(ci, /== 'run'/);
});

test("plan: a newer push ends the older run on a branch only, and a run by hand takes nothing over", () => {
  // On main a started run is finished (pushes closer than the longest job would cancel every run and starve the rolling build).
  assert.match(ci, /cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/main' \}\}/);
  assert.doesNotMatch(ci, /cancel-in-progress: true/);
  assert.match(ci, /workflow_dispatch:\n {4}inputs:\n {6}full:/);
  assert.match(jobText("plan"), /\n {10}full: \$\{\{ inputs\.full \}\}\n/);
});

test("the kit: every action of appkit's ci-kit on one commit, and its guard runs in hygiene", () => {
  const commits = new Set([...ci.matchAll(/WKDSteve\/appkit\/ci-kit\/[\w-]+@([0-9a-f]{40})/g)].map((m) => m[1]));
  assert.equal(commits.size, 1, `the kit on ${commits.size} commits`);
  assert.ok(steps("hygiene").some((s) => /uses: WKDSteve\/appkit\/ci-kit\/check@/.test(s)), "the guard of the kit does not run");
  // Neovim of tools/nvim.lock through the kit, not inline, in each job that runs it
  for (const job of ["browser", "web", "rust"]) {
    assert.ok(steps(job).some((s) => s.includes("Neovim of tools/nvim.lock") && /uses: WKDSteve\/appkit\/ci-kit\/nvim@/.test(s)), `${job}: Neovim not by the kit`);
  }
  assert.doesNotMatch(ci, /sha256sum -c/, "an inline Neovim install is left");
});

test("hygiene: check-lock-age runs through appkit ci-kit/lock-age, not by steps of its own", () => {
  // The script keeps what it found when it stops half way; saved under the key of Cargo.lock that half cache would be a
  // hit for every later run, and nothing would ever complete it. The kit saves only after a check that went through
  // (appkit 3ff4619, held by its ci-kit/test_ci_kit.py), so the job takes the kit and keeps no cache steps beside it.
  const list = steps("hygiene");
  const kit = list[find(list, "ci-kit/lock-age@")];
  assert.match(kit, /uses: WKDSteve\/appkit\/ci-kit\/lock-age@[0-9a-f]{40} # v\d+\.\d+\.\d+\n/);
  assert.match(condition(kit), /!cancelled\(\)/, "a red step before it would skip the check");
  assert.ok(!list.some((s) => /actions\/cache\/|check-lock-age\.py/.test(s)), "an inline lock-age step is left");
});

test("hygiene: the job has time for the lock-age step without the cached dates", () => {
  // Run 53238543224: GitHub had dropped the cache, the checker asks for one crate in 1.05 s, and the job ended at its limit.
  const lock = readFileSync(fileURLToPath(new URL("../Cargo.lock", import.meta.url)), "utf8");
  const crates = lock.match(/^source = "registry\+/gm)?.length ?? 0;
  assert.ok(crates > 0, "no crate found in Cargo.lock");
  const limit = Number(jobText("hygiene").match(/^ {4}timeout-minutes: (\d+)$/m)?.[1]);
  const needed = Math.ceil((crates * 1.05) / 60) + 5; // and five minutes for the other steps and slow answers
  assert.ok(limit >= needed, `hygiene may run ${limit} min, ${crates} crates need ${needed}`);
});

test("rust: both cargo test steps run with --no-fail-fast, so a red test binary does not hide the ones after it", () => {
  // Run 46222081843: push.rs was red and hid the red search_route.rs behind it until the next run.
  const list = steps("rust");
  for (const text of ["cargo test --workspace", "-p hub-testkit -- --test-threads"]) {
    assert.match(list[find(list, text)], /cargo test [^\n]*--no-fail-fast/, `${text} stops at the first red binary`);
  }
});
