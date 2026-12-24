#!/usr/bin/env node
// Publishes the built page into a clone of tasks-web (the step "Publish to tasks-web" of .github/workflows/web.yml):
//
//   node tools/web-publish.mjs --clone=<dir> --artifact=<dir> --sum=<sha256> --notices=ui/web/THIRD-PARTY-NOTICES.md \
//     --sha=<full id> --ref=<branch> [--no-push]
//
// The page was built and tested on another machine (job `build`) and comes as an artifact: `--artifact` must hold
// tasks.html and nothing else, with the SHA-256 the build named in its output, or nothing is published.
// It copies the page and its notices, writes SHA256SUMS of every page, and commits and pushes when that changed
// anything; a page that did not change is not committed again.
//
// The built page carries characters the global pre-commit hook of the runner refuses in an added line (FALLEN-01 of
// the maintainer's rules): a byte order mark and a soft hyphen that the minifier writes as themselves (the whitespace
// list of the Svelte runtime, the hyphen of "Ganztägig" in i18n-de, the BOM before a CSV), and the packed entity table
// of markdown-it, in which `u3dca3` stands as a word of its own. They are meant, and the table cannot be written
// differently, so the clone keeps `tasks.html control-chars` in its .gitattributes: the way the hook names for a file
// that holds such characters on purpose. Not `ALLOW_CONTROL_CHARS=1`, which would let every file of the commit pass,
// and never `--no-verify`.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ATTRIBUTE = "tasks.html control-chars";

const KEYS = ["clone", "artifact", "sum", "notices", "sha", "ref"];

function parse(argv) {
  const out = { push: true };
  for (const arg of argv) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!m) throw new Error(`unknown argument: ${arg}`);
    if (m[1] === "no-push") out.push = false;
    else if (KEYS.includes(m[1]) && m[2]) out[m[1]] = m[2];
    else throw new Error(`unknown argument: ${arg}`);
  }
  for (const key of KEYS) if (!out[key]) throw new Error(`missing --${key}=`);
  return out;
}

function git(cwd, ...args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (run.error) throw run.error;
  return run;
}

function must(cwd, ...args) {
  const run = git(cwd, ...args);
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed (${run.status}):\n${run.stderr}${run.stdout}`);
  return run.stdout;
}

/** The .gitattributes text with the attribute of the page, the rest kept as it was (true when it changed). */
export function withAttribute(text) {
  const lines = text.split(/\r?\n/);
  if (lines.some((l) => l.trim() === ATTRIBUTE)) return { text, changed: false };
  const base = text === "" || text.endsWith("\n") ? text : `${text}\n`;
  return { text: `${base}${ATTRIBUTE}\n`, changed: true };
}

/** SHA256SUMS of the pages of `dir`, as `sha256sum *.html` writes it on the runner (binary mode, sorted by name). */
export function sums(dir) {
  return readdirSync(dir)
    .filter((n) => n.endsWith(".html"))
    .sort()
    .map((n) => `${createHash("sha256").update(readFileSync(join(dir, n))).digest("hex")} *${n}\n`)
    .join("");
}

/** The page of the artifact folder `dir`: tasks.html alone, a plain file with the SHA-256 `sum`. Throws otherwise. */
export function pageOf(dir, sum) {
  const names = readdirSync(dir);
  if (names.length !== 1 || names[0] !== "tasks.html") throw new Error(`the artifact holds ${names.join(", ") || "nothing"}, not tasks.html alone`);
  const page = join(dir, "tasks.html");
  if (!lstatSync(page).isFile()) throw new Error("tasks.html of the artifact is not a plain file");
  if (!/^[0-9a-f]{64}$/.test(sum)) throw new Error(`not a SHA-256: ${sum}`);
  const got = createHash("sha256").update(readFileSync(page)).digest("hex");
  if (got !== sum) throw new Error(`tasks.html of the artifact has the SHA-256 ${got}, the build named ${sum}`);
  return page;
}

export function publish(o) {
  copyFileSync(o.page, join(o.clone, "tasks.html"));
  copyFileSync(o.notices, join(o.clone, "THIRD-PARTY-NOTICES.md"));
  const attributes = join(o.clone, ".gitattributes");
  const kept = withAttribute(existsSync(attributes) ? readFileSync(attributes, "utf8") : "");
  if (kept.changed) writeFileSync(attributes, kept.text);
  writeFileSync(join(o.clone, "SHA256SUMS"), sums(o.clone));
  must(o.clone, "add", "--", ".gitattributes", "tasks.html", "SHA256SUMS", "THIRD-PARTY-NOTICES.md");
  if (git(o.clone, "diff", "--cached", "--quiet").status === 0) return "same";
  must(o.clone, "commit", "--quiet", "-m", `tasks.html, built from tasks-desktop@${o.sha} (${o.ref})`);
  if (o.push !== false) must(o.clone, "push", "--quiet", "origin", "HEAD");
  return "published";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const o = parse(process.argv.slice(2));
    const result = publish({ ...o, page: pageOf(o.artifact, o.sum) });
    console.log(result === "same" ? "tasks.html is the same as the published one" : "published");
  } catch (e) {
    console.error(`web-publish: ${e.message}`);
    process.exit(1);
  }
}
