// Tests of tools/web-decide.mjs:  node --test "tools/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { check, decide, newestGreen } from "./web-decide.mjs";

let repo;
const ids = {};

function git(...args) {
  const run = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

function commit(name, file, text) {
  mkdirSync(join(repo, file, ".."), { recursive: true });
  writeFileSync(join(repo, file), text);
  git("add", "--", file);
  git("commit", "--quiet", "--no-verify", "-m", name);
  ids[name] = git("rev-parse", "HEAD");
}

const built = (name, length = 40) => `tasks.html, built from tasks-desktop@${ids[name].slice(0, length)} (main)`;

before(() => {
  repo = mkdtempSync(join(tmpdir(), "tasks-desktop-web-decide-"));
  git("init", "--quiet", "--initial-branch=main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "test");
  git("config", "commit.gpgsign", "false");
  commit("base", "ui/a.ts", "1");
  commit("page", "ui/a.ts", "2");
  commit("docs", "README.md", "readme");
  commit("rust", "crates/x.rs", "fn main() {}");
  commit("engine", "engine.lock", "commit = abc");
  commit("logo", "assets/icons/tasks-web/tasks-web-small.svg", "<svg/>");
  git("checkout", "--quiet", "-b", "side", ids.base);
  commit("side", "ui/b.ts", "side");
  git("checkout", "--quiet", "main");
});

after(() => rmSync(repo, { recursive: true, force: true }));

test("publishes a newer commit that changes the page or the engine pin", () => {
  assert.equal(decide(repo, ids.page, built("base")).go, true);
  assert.equal(decide(repo, ids.engine, built("rust")).go, true);
});

test("publishes a newer commit that changes only what the page bundles from outside ui: the help, the logos", () => {
  assert.equal(decide(repo, ids.docs, built("page")).go, true);
  assert.equal(decide(repo, ids.logo, built("engine")).go, true);
});

test("does not publish the same commit, or one the published commit already has", () => {
  assert.equal(decide(repo, ids.page, built("page")).go, false);
  assert.equal(decide(repo, ids.base, built("page", 7)).go, false);
});

test("does not publish a newer commit that changes nothing of the page", () => {
  // Only crates/ changed since the published page.
  const { go, why } = decide(repo, ids.rust, built("docs"));
  assert.equal(go, false);
  assert.match(why, /nothing of ui, engine.lock, README.md, docs, assets\/icons changed/);
});

test("publishes when the page came from a branch off the line, or from a commit not known here", () => {
  assert.equal(decide(repo, ids.rust, built("side")).go, true);
  assert.equal(decide(repo, ids.page, "Initial commit").go, true);
  assert.equal(decide(repo, ids.page, `tasks.html, built from tasks-desktop@${"f".repeat(40)} (main)`).go, true);
});

test("a commit that is not there is an error, not a quiet stop", () => {
  assert.throws(() => decide(repo, "0".repeat(40), built("page")), /no commit/);
});

test("builds the newest green commit that has the run's commit, whichever waiting run is left", () => {
  // The web run of "page" waited and was replaced by that of the older "base" (its CI ended later): base's run
  // builds the newest green state, in any order of the list, and passes over red, unknown and side commits.
  const greens = [ids.base, ids.side, "f".repeat(40), ids.page, ids.docs];
  assert.equal(newestGreen(repo, ids.base, greens), ids.docs);
  assert.equal(newestGreen(repo, ids.base, [...greens].reverse()), ids.docs);
  assert.equal(decide(repo, newestGreen(repo, ids.base, greens), built("base")).go, true);
  // Nothing green ahead of it: the run's own commit.
  assert.equal(newestGreen(repo, ids.logo, greens), ids.logo);
  assert.equal(newestGreen(repo, ids.page, []), ids.page);
});

test("the CLI prints the commit it decided on", () => {
  const run = spawnSync(process.execPath, [join(import.meta.dirname, "web-decide.mjs"), `--repo=${repo}`, `--sha=${ids.base}`,
    `--green=${ids.page},${ids.docs}`, `--subject=${built("base")}`], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, `sha=${ids.docs}\ngo=true\n`);
});

test("--check: only a commit of main, never one older than the published page", () => {
  assert.equal(check(repo, ids.page, built("base"), "main").go, true);
  // the same commit again is fine (nothing is committed), and so is one that changes nothing of the page
  assert.equal(check(repo, ids.page, built("page"), "main").go, true);
  assert.equal(check(repo, ids.rust, built("docs"), "main").go, true);
  assert.equal(check(repo, ids.page, built("docs"), "main").go, false);
  assert.throws(() => check(repo, ids.side, built("base"), "main"), /not on main/);
  // a page once built from a branch, or from a commit not known here, does not hold main back
  assert.equal(check(repo, ids.page, built("side"), "main").go, true);
  assert.equal(check(repo, ids.page, "Initial commit", "main").go, true);

  const cli = (sha, subject) => spawnSync(process.execPath, [join(import.meta.dirname, "web-decide.mjs"), "--check",
    `--repo=${repo}`, `--sha=${sha}`, "--main=main", `--subject=${subject}`], { encoding: "utf8" });
  assert.equal(cli(ids.page, built("docs")).stdout, `sha=${ids.page}\ngo=false\n`);
  assert.equal(cli(ids.page, built("base")).stdout, `sha=${ids.page}\ngo=true\n`);
  assert.equal(cli(ids.side, built("base")).status, 1);
});

test("the workflow reads the published commit from the last commit of the page, not of tasks-web", (t) => {
  // Under Windows the bash of Git, as in web.yml: a plain `bash` may be the one of WSL.
  const bash = process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";
  if (process.platform === "win32" && !existsSync(bash)) return t.skip("no bash of Git here");
  const workflow = readFileSync(join(import.meta.dirname, "..", ".github", "workflows", "web.yml"), "utf8").replaceAll("\r\n", "\n");
  const step = workflow.slice(workflow.indexOf("- id: published"), workflow.indexOf("- id: green"));
  const script = /run: \|\n((?: {10}.*\n)+)/.exec(step)?.[1].replace(/^ {10}/gm, "");
  assert.ok(script, "the step `published` has a script");

  const dir = mkdtempSync(join(tmpdir(), "tasks-web-published-"));
  try {
    const web = join(dir, "tasks-web").replaceAll("\\", "/");
    mkdirSync(web);
    const inWeb = (...args) => {
      const run = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false",
        "-c", "core.hooksPath=/dev/null", ...args], { cwd: web, encoding: "utf8" });
      assert.equal(run.status, 0, run.stderr);
    };
    inWeb("init", "-q", "-b", "main");
    for (const [file, subject] of [["tasks.html", built("docs")], ["README.md", "docs: how to open the page"]]) {
      writeFileSync(join(web, file), subject);
      inWeb("add", file);
      inWeb("commit", "-q", "-m", subject);
    }
    const output = join(dir, "output");
    const run = spawnSync(bash, ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c",
      script.replaceAll("https://github.com/WKDSteve/tasks-web", web)],
    { cwd: web, encoding: "utf8", env: { ...process.env, RUNNER_TEMP: dir.replaceAll("\\", "/"), GITHUB_OUTPUT: output.replaceAll("\\", "/") } });
    assert.equal(run.status, 0, run.stderr);
    const subject = /^subject=(.*)$/m.exec(readFileSync(output, "utf8"))?.[1];
    assert.equal(subject, built("docs"));
    // And so a green run that changes nothing of the page publishes nothing.
    assert.equal(decide(repo, ids.rust, subject).go, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
