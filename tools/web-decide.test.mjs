// Tests of tools/web-decide.mjs:  node --test "tools/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { decide } from "./web-decide.mjs";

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
