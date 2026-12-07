// The way the README tells a person to install on Windows: the program and SHA256SUMS downloaded in the browser (so
// they keep the mark of the internet), the program checked with Get-FileHash, then installed from the download folder
// (appkit release-kit README, "How a person installs on Windows"). The README names no line that pipes a download into
// Invoke-Expression or makes a script block of one, no interpreter with the execution policy switched off, and no
// silent setup: that goes around the mark and the execution policy, the pattern an EDR reads as an attack.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

// The same patterns as the release-kit's publish.sh (PIPED_INSTALL_LINE) and appkit's InstallLineTest.
const PIPED =
  /(?:^|[^\w-])(?:irm|iwr|Invoke-RestMethod|Invoke-WebRequest)\s[^\n]*\|\s*(?:iex|Invoke-Expression)(?![\w-])|\[scriptblock\]::Create\(\s*\(\s*(?:irm|iwr|Invoke-RestMethod|Invoke-WebRequest)(?![\w-])/i;
const BYPASS = /-(?:ExecutionPolicy|ep|ex)\s+Bypass\b/i;
const SILENT = /\s\/(?:S|VERYSILENT)\b/;

/** The Windows file of the rolling build, as rolling.yml publishes it. */
function rollingAsset() {
  const match = read(".github/workflows/rolling.yml").match(/^\s+windows-rolling-asset: (\S+)$/m);
  assert.ok(match, "rolling.yml: no windows-rolling-asset");
  return match[1];
}

test("the patterns find the lines of before", () => {
  const url = "https://github.com/WKDSteve/tasks-desktop/releases/download/latest/install.ps1";
  assert.match(`irm ${url} | iex`, PIPED);
  assert.match(`& ([scriptblock]::Create((irm ${url}))) -InstallArgs '--shortcut'`, PIPED);
  assert.match("powershell -ExecutionPolicy Bypass -File .\\install.ps1", BYPASS);
  assert.match("tasks-desktop-setup.exe /S", SILENT);
  assert.doesNotMatch("a line that pipes a download into `Invoke-Expression`", PIPED);
});

test("the README pipes no download into iex, switches no execution policy off and installs nothing silently", () => {
  const lines = read("README.md").split(/\r?\n/);
  assert.deepEqual(
    lines.filter((l) => PIPED.test(l) || BYPASS.test(l) || SILENT.test(l)),
    [],
  );
});

test("the README checks the program of the rolling build against SHA256SUMS", () => {
  const text = read("README.md");
  const asset = rollingAsset();
  assert.ok(text.includes(`$f = '${asset}'; if ((Get-Content .\\SHA256SUMS) -match`), `no check line for ${asset}`);
  assert.ok(text.includes("releases/tag/latest"), "no link to the rolling build");
});
