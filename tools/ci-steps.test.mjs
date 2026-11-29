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

test("ui and hygiene: the checks do not wait for each other", () => {
  const ui = steps("ui");
  const install = find(ui, "pnpm install --frozen-lockfile");
  for (const step of ui.slice(install + 1)) assert.match(condition(step), /!cancelled\(\)/, `ui step without !cancelled():\n${step}`);
  assert.ok(condition(ui[find(ui, "check-bundle-size.py")]).includes("steps.build.outcome == 'success'"), "the budget does not wait for the build");
  for (const step of steps("hygiene").filter((s) => /\brun: /.test(s))) {
    assert.match(condition(step), /!cancelled\(\)/, `hygiene step without !cancelled():\n${step}`);
  }
});

// The plan of the run (job plan, `testing ci reuse`): which jobs a push needs. A job that is left out must be visible
// as skipped and must have been green before for the same paths; the paths of the jobs are named once, in plan.

/** The text of one job, up to the next job. */
function jobText(job) {
  const start = ci.indexOf(`\n  ${job}:\n`);
  assert.ok(start >= 0, `no job ${job}`);
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}
const jobIf = (job) => (jobText(job).match(/^ {4}if: (.*)$/m) ?? [])[1] ?? "";

test("plan: every job but plan waits for plan and is left out only when plan says reuse (or no part runs)", () => {
  for (const job of ["hygiene", "ui", "rust", "web"]) {
    assert.match(jobText(job), /^ {4}needs: plan$/m, `${job} does not need plan`);
    assert.ok(jobIf(job).includes(`needs.plan.outputs.${job} != 'reuse'`), `${job} is not left out by plan's output`);
  }
  for (const job of ["hub", "browser"]) {
    assert.match(jobText(job), /^ {4}needs: (plan|\[plan, hub\])$/m, `${job} does not need plan`);
    assert.ok(jobIf(job).includes("needs.plan.outputs.parts != '[]'"), `${job} is not left out when no part runs`);
  }
  assert.match(jobText("browser"), /part: \$\{\{ fromJSON\(needs\.plan\.outputs\.parts\) \}\}/, "the parts are not plan's");
});

test("plan: the paths are named once, in plan, never as a filter per job or per trigger", () => {
  assert.doesNotMatch(ci, /^\s*paths(-ignore)?:/m, "a paths filter in ci.yml (the paths belong in the plan job)");
  const plan = jobText("plan");
  for (const key of ["ui", "rust", "web", "hygiene"]) assert.match(plan, new RegExp(`--job=${key}(?![\\w-])`), `plan names no paths of ${key}`);
  assert.match(plan, /--job=hygiene=\)/, "hygiene needs the empty path list --job=<key>= (testing ci reuse rejects --job=<key>)");
  assert.match(plan, /--job="browser\$\{part\}=/, "plan names no paths of the browser parts");
  // the name of a part in the run is the name testing ci reuse looks the job up by
  assert.match(plan, /--name="browser\$\{part\}:browser \(\$\{part\}\/4\)"/);
  assert.match(jobText("browser"), /name: browser \(\$\{\{ matrix\.part \}\}\/4\)/);
});

test("plan: what changes every job is in every path list, and a failing plan runs everything", () => {
  const plan = jobText("plan");
  const common = plan.match(/common="([^"]+)"/)?.[1] ?? "";
  // `.gitattributes` decides how every file is checked out (line endings): a change of it reaches every job.
  for (const need of ["tools", ".github", ".gitattributes", "engine.lock", "mobile.lock", "Cargo.toml", "Cargo.lock", "ui/package.json", "ui/pnpm-lock.yaml"]) {
    assert.ok(common.split(",").includes(need), `${need} is not in the common paths`);
  }
  assert.match(plan, /--job=ui="\$\{common\},ui"/);
  assert.match(plan, /hub="\$\{common\},crates,ui,/);
  // web reads ui/ and nothing of the crates; rust reads of ui/ only what its tests name (the words of the sorts, the
  // data classes of the web page), so a change of ui/src alone leaves rust out and a change of the crates leaves web out.
  assert.match(plan, /--job=web="\$\{common\},ui"/);
  const rustPaths = plan.match(/--job=rust="([^"]+)"/)?.[1] ?? "";
  assert.ok(!rustPaths.includes("${hub}"), "rust takes all of ui/ (hub) again");
  assert.match(plan, /rustui="ui\/web,ui\/src\/web,ui\/src\/lib\/sort\.ts"/);
  assert.ok(rustPaths.includes("${rustui}") && rustPaths.includes("crates"), "rust does not read the crates and its files of ui/");
  const reuse = plan.slice(plan.indexOf("id: reuse"));
  assert.match(reuse.slice(0, reuse.indexOf("run:")), /continue-on-error: true/, "a failing step of plan must not stop the run");
  // no output of plan is `reuse` when the step failed: every consumer compares with `!= 'reuse'`, never `== 'run'`
  assert.doesNotMatch(ci, /outputs\.\w+ == 'run'/);
});

test("plan: a newer push ends the older run on a branch only, and a run by hand takes nothing over", () => {
  // On main a started run is finished (pushes closer than the longest job would cancel every run and starve the rolling build).
  assert.match(ci, /cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/main' \}\}/);
  assert.doesNotMatch(ci, /cancel-in-progress: true/);
  assert.match(ci, /workflow_dispatch:\n {4}inputs:\n {6}full:/);
  assert.match(jobText("plan"), /TESTING_REUSE: \$\{\{ inputs\.full && 'off' \|\| '' \}\}/);
});

test("hygiene: the dates of check-lock-age are saved only after a run that went through", () => {
  // The script keeps what it found when it stops half way; saved under the key of Cargo.lock that half cache would be a
  // hit for every later run, and nothing would ever complete it.
  const save = steps("hygiene").find((s) => s.includes("actions/cache/save"));
  assert.ok(save, "the cache of the publication dates is not saved");
  assert.match(condition(save), /steps\.lock-age\.outcome == 'success'/);
  assert.doesNotMatch(condition(save), /outcome != 'skipped'/);
});

test("plan: testing.nvim finds its lib.nvim in the checkout of plan, not at the pinned engine's path", () => {
  const reuse = jobText("plan");
  assert.match(reuse.slice(reuse.indexOf("id: reuse")), /LIB_NVIM_DIR: \$\{\{ github\.workspace \}\}\/\.deps\/lib\.nvim/);
});

test("rust: both cargo test steps run with --no-fail-fast, so a red test binary does not hide the ones after it", () => {
  // Run 46222081843: push.rs was red and hid the red search_route.rs behind it until the next run.
  const list = steps("rust");
  for (const text of ["cargo test --workspace", "-p hub-testkit -- --test-threads"]) {
    assert.match(list[find(list, text)], /cargo test [^\n]*--no-fail-fast/, `${text} stops at the first red binary`);
  }
});
