// The packer of the single-file page: what the file holds, what it escapes, and what the build refuses. Synthetic
// script, style and parts; no vite run.
//
//   node --experimental-strip-types --test web/pack.test.mjs        (from ui/)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { PAGE_STYLE } from '../src/web/page-style.ts';
import { assemble, coreStyle, CSP, inlineScript, inlineStyle, PAGE_PART_IDS, STYLE_PART_ID, verifyShell } from './pack.mjs';

const parts = Object.fromEntries(PAGE_PART_IDS.filter((id) => id !== STYLE_PART_ID).map((id) => [id, Buffer.from(`part ${id} ☃`)]));
const page = (over = {}) => assemble({ css: 'body{margin:0}', js: 'console.log(1)', parts, build: 'abc1234', ...over });

test('the file holds the policy, the script inline, and the style and every part packed', () => {
  const html = page();
  assert.deepEqual(verifyShell(html), []);
  assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${CSP}">`));
  assert.ok(html.includes(`<style>${coreStyle()}</style>`), 'the colours of the start are in the head');
  assert.ok(!html.includes('body{margin:0}'), 'the style is not there as plain text');
  assert.match(html, /<script type="module">console\.log\(1\)<\/script>/);
  assert.match(html, /build abc1234/);
  for (const id of PAGE_PART_IDS) {
    const m = html.match(new RegExp(`<script id="${id}" type="application/octet-stream">([^<]*)</script>`));
    assert.ok(m, id);
    assert.equal(gunzipSync(Buffer.from(m[1].replace(/\s+/g, ''), 'base64')).toString('utf8'), id === STYLE_PART_ID ? 'body{margin:0}' : `part ${id} ☃`, id);
  }
});

test('the head has the ground and the colour of the text out of the palette, for every theme', () => {
  assert.equal(STYLE_PART_ID, PAGE_STYLE, 'the packer and the page name the same part');
  const core = coreStyle('/* x */ :root {\n  --bg: light-dark(#eee, #111);\n  --text: light-dark(#222, #ddd);\n  --bad: red;\n}');
  assert.equal(
    core,
    ':root{color-scheme:light dark;--bg: light-dark(#eee, #111);--text: light-dark(#222, #ddd)}' +
      ':root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}body{background:var(--bg);color:var(--text)}',
  );
  assert.throws(() => coreStyle(':root { --bg: #fff; }'), /palette has no --text/);
});

test('the policy lets the page reach api.github.com and no other address, and loads nothing', () => {
  for (const directive of ["default-src 'none'", 'connect-src https://api.github.com', "base-uri 'none'", "form-action 'none'", 'worker-src blob:']) {
    assert.ok(CSP.includes(directive), directive);
  }
  assert.ok(!/https?:|\*/.test(CSP.replace('; connect-src https://api.github.com;', ';')), 'no other address and no wildcard in the policy');
  assert.ok(!CSP.includes("'unsafe-eval'"), 'wasm-unsafe-eval only');
  assert.ok(CSP.split('; ').includes('media-src blob:'), 'a recording plays from bytes the page holds, from nowhere else');
});

test('the policy demands Trusted Types with the two policies of the page and no wider one', () => {
  assert.ok(CSP.includes("require-trusted-types-for 'script'"), CSP);
  assert.ok(CSP.split('; ').includes('trusted-types svelte-trusted-html tasks-web'), CSP);
});

test('a script cannot end its own element, a style cannot either', () => {
  const html = page({ js: 'const a = "</script><img src=x>"; const b = "<!-- x";' });
  assert.deepEqual(verifyShell(html), [], 'the end tag in the script does not become markup');
  assert.equal(inlineScript('"</SCRIPT>"'), '"<\\/SCRIPT>"');
  assert.equal(inlineScript('"<!--"'), '"<\\!--"');
  assert.throws(() => inlineStyle('a{} </style><script>x</script>'), /<\/style/);
});

test('the build refuses a shell that loads something or lacks something', () => {
  const good = page();
  const bad = (html, pattern, label) => assert.match(verifyShell(html).join('\n'), pattern, label);
  bad(good.replace('<script type="module">', '<script type="module" src="app.js">'), /loads a file \(src=\)/, 'a script with a source');
  bad(good.replace('</head>', '<link rel="stylesheet" href="style.css"></head>'), /loads a file \(href=\)/, 'a linked style');
  bad(good.replace('<div id="app">', '<img src="x.png"><div id="app">'), /src=/, 'an image');
  bad(good.replace('</head>', '<base href="/"></head>'), /href=/, 'a base');
  bad(good.replace('</head>', '<meta http-equiv="refresh" content="0;url=/x"></head>'), /refresh/, 'a refresh');
  bad(good.replace('<div id="app">', '<p>see https://example.com/x</p><div id="app">'), /URL in the page/, 'an address in the shell');
  bad(good.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''), /CSP meta/, 'no policy');
  bad(good.replace('connect-src https://api.github.com', "connect-src 'self'"), /CSP meta/, 'a policy that lets connections through');
  bad(good.replace('connect-src https://api.github.com', 'connect-src https://api.github.com https://example.com'), /CSP meta/, 'a policy with a second address');
  bad(good.replace('<script id="wasm"', '<script id="other"'), /part "wasm" is missing/, 'a part is missing');
  bad(good.replace('</body>', '<script>alert(1)</script></body>'), /neither a part nor the module/, 'a stray script');
  bad(good.replace('<script type="module">', '<script type="module">1</script><script type="module">'), /one inline module script, found 2/, 'two modules');
});

test('what is inside the script and the style is not the shell: an address in the compiled code does not fail the build', () => {
  // The compiled code holds namespaces and links (`http://www.w3.org/2000/svg`, an issue address). What it does at run
  // time is the browser test's to check, with the requests counted.
  const html = page({ js: 'const ns = "http://www.w3.org/2000/svg"; const t = `<a href="https://github.com/x">`;', css: '@namespace svg url(http://www.w3.org/2000/svg);' });
  assert.deepEqual(verifyShell(html), []);
});

test('parts must be bytes, and all four must be given', () => {
  assert.throws(() => assemble({ css: '', js: '', parts: { worker: Buffer.from('x') }, build: 'b' }), /parts missing: wasm, bundle, shim/);
  assert.throws(() => assemble({ css: '', js: '', parts: { ...parts, wasm: 'text' }, build: 'b' }), /parts missing: wasm/);
});
