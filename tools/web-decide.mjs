#!/usr/bin/env node
// Whether web.yml publishes a commit to tasks-web after a CI run (the job `decide`):
//
//   node tools/web-decide.mjs --sha=<commit> --subject=<subject of the last commit of tasks-web> [--repo=<dir>]
//
// Prints `go=true` or `go=false` (for $GITHUB_OUTPUT) and, on stderr, why. The subject names the commit the published
// page was built from ("tasks.html, built from tasks-desktop@<sha> (main)"). Not published:
// - the same commit, or one the published commit already contains (a CI run that ends after a newer one);
// - a commit with nothing changed for the page since the published one (`ui/`, `engine.lock`, and what the page
//   bundles from outside `ui/`: the help `README.md` and `docs/*.md`, the logos in `assets/icons/`): the page would
//   only differ in its build name, and every such push would add a file of megabytes to tasks-web.
// Published: everything else, also when the published commit is unknown or not on the line of this commit (built by
// hand from a branch): the page is never stuck behind it. A git failure ends with exit 1 (the run is red, not quiet).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * The paths whose change makes a new page: the page itself, the engine it bundles, and what it bundles from outside
 * `ui/` (the help: `ui/src/lib/docTexts.ts` and `ui/vite.config.ts`; the logos: `ui/src/lib/logo.ts`).
 */
export const PAGE_PATHS = ["ui", "engine.lock", "README.md", "docs", "assets/icons"];

function git(repo, args) {
  const run = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  if (run.error) throw run.error;
  return { code: run.status, out: (run.stdout ?? "").trim(), err: (run.stderr ?? "").trim() };
}

/** `git merge-base --is-ancestor a b` as a boolean; any other answer than 0 or 1 is an error. */
function isAncestor(repo, a, b) {
  const run = git(repo, ["merge-base", "--is-ancestor", a, b]);
  if (run.code === 0) return true;
  if (run.code === 1) return false;
  throw new Error(`git merge-base --is-ancestor ${a} ${b}: ${run.err || `exit ${run.code}`}`);
}

/** The commit the subject names, as a full id of this repository, or null when it names none that is here. */
export function publishedCommit(repo, subject) {
  const m = /built from tasks-desktop@([0-9a-f]{7,40})\b/.exec(subject ?? "");
  if (!m) return null;
  const run = git(repo, ["rev-parse", "--verify", "--quiet", `${m[1]}^{commit}`]);
  return run.code === 0 ? run.out : null;
}

/** { go, why } for the commit `sha` against the page named by `subject`. */
export function decide(repo, sha, subject) {
  const head = git(repo, ["rev-parse", "--verify", `${sha}^{commit}`]);
  if (head.code !== 0) throw new Error(`no commit ${sha}: ${head.err}`);
  const full = head.out;
  const published = publishedCommit(repo, subject);
  if (!published) return { go: true, why: "the published commit is not known here" };
  if (isAncestor(repo, full, published)) return { go: false, why: `tasks-web is built from ${published}, which has ${full}` };
  if (!isAncestor(repo, published, full)) return { go: true, why: `${published} is not on the line of ${full}` };
  const diff = git(repo, ["diff", "--quiet", published, full, "--", ...PAGE_PATHS]);
  if (diff.code === 0) return { go: false, why: `nothing of ${PAGE_PATHS.join(", ")} changed since ${published}` };
  if (diff.code !== 1) throw new Error(`git diff: ${diff.err || `exit ${diff.code}`}`);
  return { go: true, why: `${full} is newer than ${published}` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(
    process.argv.slice(2).map((a) => {
      const [k, ...v] = a.replace(/^--/, "").split("=");
      return [k, v.join("=")];
    }),
  );
  try {
    const { go, why } = decide(args.repo || process.cwd(), args.sha || "HEAD", args.subject ?? "");
    console.error(why);
    console.log(`go=${go}`);
  } catch (error) {
    console.error(String(error instanceof Error ? error.message : error));
    process.exit(1);
  }
}
