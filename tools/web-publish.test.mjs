// Tests of tools/web-publish.mjs:  node --test "tools/*.test.mjs"
//
// Against a local tasks-web (a bare origin and its clone) whose pre-commit hook refuses a byte order mark inside
// tasks.html unless the file has the attribute `control-chars`, as the global hook of the runner does (run 49718999226
// went red there on the built page).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { ATTRIBUTE, pageOf, publish, sums, withAttribute } from "./web-publish.mjs";

const roots = [];
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function git(cwd, ...args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(run.status, 0, `git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
}

// the refusal of the global hook, cut down to the one character of the test
const HOOK = `#!/bin/sh
bom="$(printf '\\357\\273\\277')"
if git diff --cached --name-only | grep -qx tasks.html && git show :tasks.html | LC_ALL=C grep -q "$bom"; then
  case "$(git check-attr control-chars -- tasks.html)" in
    *": set" | *": allow") ;;
    *) echo "pre-commit: tasks.html: byte order mark inside the file" >&2; exit 1 ;;
  esac
fi
`;

let root, origin, clone, page, notices;

function setup({ attributes } = {}) {
  root = mkdtempSync(join(tmpdir(), "tasks-desktop-web-publish-"));
  roots.push(root);
  origin = join(root, "origin.git");
  clone = join(root, "clone");
  const hooks = join(root, "hooks");
  mkdirSync(hooks);
  writeFileSync(join(hooks, "pre-commit"), HOOK);
  chmodSync(join(hooks, "pre-commit"), 0o755);
  git(root, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  git(root, "clone", "--quiet", origin, clone);
  for (const [k, v] of [
    ["user.email", "test@example.invalid"],
    ["user.name", "test"],
    ["commit.gpgsign", "false"],
    ["core.hooksPath", hooks],
  ])
    git(clone, "config", k, v);
  writeFileSync(join(clone, "README.md"), "tasks-web\n");
  if (attributes !== undefined) writeFileSync(join(clone, ".gitattributes"), attributes);
  git(clone, "add", "--", ".");
  git(clone, "commit", "--quiet", "-m", "start");
  git(clone, "push", "--quiet", "origin", "HEAD");
  page = join(root, "tasks.html");
  notices = join(root, "NOTICES.md");
  // a BOM inside the file, as the Svelte runtime and the CSV export leave it in the build
  writeFileSync(page, "<!doctype html>\n<script>const ws = `\\r\\f \uFEFF`;</script>\n");
  writeFileSync(notices, "notices\n");
}

const options = (extra = {}) => ({ clone, page, notices, sha: "a".repeat(40), ref: "main", ...extra });

beforeEach(() => setup());

test("the hook of the test refuses the page without the attribute (else the next test proves nothing)", () => {
  writeFileSync(join(clone, "tasks.html"), readFileSync(page));
  git(clone, "add", "--", "tasks.html");
  const run = spawnSync("git", ["commit", "--quiet", "-m", "x"], { cwd: clone, encoding: "utf8" });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /byte order mark/);
});

test("a page with a byte order mark is published: the clone keeps the attribute, origin gets the commit", () => {
  assert.equal(publish(options()), "published");
  const tip = git(origin, "log", "-1", "--format=%s", "main");
  assert.equal(tip, `tasks.html, built from tasks-desktop@${"a".repeat(40)} (main)`);
  assert.equal(git(origin, "show", "main:.gitattributes"), ATTRIBUTE);
  assert.deepEqual(Buffer.from(git(origin, "show", "main:tasks.html") + "\n"), readFileSync(page));
  assert.equal(git(origin, "show", "main:THIRD-PARTY-NOTICES.md"), "notices");
  assert.match(git(origin, "show", "main:SHA256SUMS"), /^[0-9a-f]{64} \*tasks\.html$/);
});

test("the same page again is not committed again", () => {
  assert.equal(publish(options()), "published");
  const tip = git(origin, "rev-parse", "main");
  assert.equal(publish(options()), "same");
  assert.equal(git(origin, "rev-parse", "main"), tip);
});

test("the attributes tasks-web has are kept, and the line is not written twice", () => {
  setup({ attributes: "*.html -text\nSHA256SUMS -text\n*.cmd text eol=crlf\n" });
  assert.equal(publish(options()), "published");
  assert.equal(git(origin, "show", "main:.gitattributes"), `*.html -text\nSHA256SUMS -text\n*.cmd text eol=crlf\n${ATTRIBUTE}`);
  assert.deepEqual(withAttribute(`a\n${ATTRIBUTE}\n`), { text: `a\n${ATTRIBUTE}\n`, changed: false });
  assert.deepEqual(withAttribute("a"), { text: `a\n${ATTRIBUTE}\n`, changed: true });
});

test("SHA256SUMS: every page of the clone, sorted, as sha256sum writes it in binary mode", () => {
  const dir = join(root, "sums");
  mkdirSync(dir);
  writeFileSync(join(dir, "tasks.html"), "b");
  writeFileSync(join(dir, "engine-check.html"), "a");
  writeFileSync(join(dir, "README.md"), "c");
  assert.equal(
    sums(dir),
    "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb *engine-check.html\n" +
      "3e23e8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d *tasks.html\n",
  );
});

test("the page of the artifact: tasks.html alone, with the sum the build named", () => {
  const dir = join(root, "artifact");
  mkdirSync(dir);
  assert.throws(() => pageOf(dir, "0".repeat(64)), /holds nothing/);
  writeFileSync(join(dir, "tasks.html"), readFileSync(page));
  const sum = createHash("sha256").update(readFileSync(page)).digest("hex");
  assert.equal(pageOf(dir, sum), join(dir, "tasks.html"));
  assert.throws(() => pageOf(dir, "0".repeat(64)), /the build named 0000/);
  assert.throws(() => pageOf(dir, ""), /not a SHA-256/);
  for (const extra of ["README.md", "zz.html"]) {
    writeFileSync(join(dir, extra), "more");
    assert.throws(() => pageOf(dir, sum), /not tasks\.html alone/, extra);
    rmSync(join(dir, extra));
  }
  writeFileSync(join(dir, "zz.html"), "more");

  // the command publishes nothing from such a folder
  const tip = git(origin, "rev-parse", "main");
  const run = spawnSync(process.execPath, [join(import.meta.dirname, "web-publish.mjs"), `--clone=${clone}`, `--artifact=${dir}`,
    `--sum=${sum}`, `--notices=${notices}`, `--sha=${"a".repeat(40)}`, "--ref=main"], { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.equal(git(origin, "rev-parse", "main"), tip);
});

test("web.yml: only `publish` runs on the maintainer's machine, and nothing of the packages runs there", () => {
  const read = (name) => readFileSync(join(import.meta.dirname, "..", ".github", "workflows", name), "utf8").replaceAll("\r\n", "\n");
  const workflow = read("web.yml");
  const jobs = Object.fromEntries(workflow.slice(workflow.indexOf("\njobs:\n")).split(/\n(?= {2}[a-z-]+:\n)/).slice(1)
    .map((text) => [/^ {2}([a-z-]+):/.exec(text)[1], text]));
  assert.deepEqual(Object.keys(jobs), ["decide", "build", "publish"]);
  for (const name of ["decide", "build"]) assert.doesNotMatch(jobs[name], /self-hosted/);
  assert.match(jobs.publish, /runs-on: \[self-hosted, windows\]/);
  assert.match(jobs.publish, /needs: \[decide, build\]/);
  assert.doesNotMatch(jobs.publish, /pnpm|npm |npx/);
  // the artifact of this run and no other
  assert.doesNotMatch(jobs.publish, /run-id:|github-token:|repository:/);
  // the versions are those of ci.yml, whose job `web` tests the same page
  for (const key of ["NODE_VERSION", "PNPM_VERSION"]) {
    const line = new RegExp(`^  ${key}: .*$`, "m");
    assert.equal(line.exec(workflow)?.[0], line.exec(read("ci.yml"))?.[0], key);
  }
});
