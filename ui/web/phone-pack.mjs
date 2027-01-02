// The files of the phone app's vault part (src/web/phone.ts), which tools/build-mobile.py --shell puts beside the page
// of tasks-mobile, in `vault/`:
//
//   pnpm phone:build          (= vite build --mode phone, then this)
//
// Out: dist-phone/vault.js (the module, from Vite), worker.js (the engine's worker, a classic script), engine.wasm,
//      engine.json (the Lua sources), shim.txt (the vim shim) and NOTICES.txt. The app carries them itself: nothing of
//      it is loaded from the network, and the page loads none of it before this way is used.

import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle, shimText } from './engine-bundle.mjs';
import { bundleJson } from './engine-page.mjs';
import { noticesText, readLock } from './notices.mjs';
import { ui, wasmBytes, workerSource } from './worker-source.mjs';

/** Every file of the part, and nothing else: tools/build-mobile.py copies these names. */
export const PHONE_FILES = Object.freeze(['NOTICES.txt', 'engine.json', 'engine.wasm', 'shim.txt', 'vault.js', 'worker.js']);

/** The files that do not come from Vite. */
export function phoneParts() {
  return {
    'NOTICES.txt': noticesText(readLock()),
    'engine.json': bundleJson(bundle()),
    'engine.wasm': wasmBytes(),
    'shim.txt': shimText(),
    'worker.js': workerSource(),
  };
}

function main() {
  const out = join(ui, 'dist-phone');
  if (!existsSync(join(out, 'vault.js'))) {
    console.error('phone-pack: no dist-phone/vault.js (vite build --mode phone makes it)');
    process.exit(1);
  }
  const parts = phoneParts();
  for (const [name, content] of Object.entries(parts)) writeFileSync(join(out, name), content);
  const there = readdirSync(out).sort();
  const extra = there.filter((name) => !PHONE_FILES.includes(name));
  if (extra.length) {
    console.error(`phone-pack: unexpected in dist-phone: ${extra.join(', ')} (the module has to be one file)`);
    process.exit(1);
  }
  console.log(`phone-pack: ${there.length} files in ${out}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
