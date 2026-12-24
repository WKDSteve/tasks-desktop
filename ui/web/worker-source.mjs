// The script of the engine's worker, as the kit makes it (appkit-web/worker-source), with the VM loader of this app:
// wasmoon is an exact dependency here, the kit depends on none. Shared by the single-file page (web/pack.mjs) and the
// engine check page (web/engine-page.mjs).

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workerSource as kitWorkerSource } from 'appkit-web/worker-source';

export const ui = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wasmoon = join(ui, 'node_modules', 'wasmoon', 'dist');

export function workerSource() {
  return kitWorkerSource({ loader: readFileSync(join(wasmoon, 'index.js'), 'utf8') });
}

/** The WASM of the VM. */
export function wasmBytes() {
  return readFileSync(join(wasmoon, 'glue.wasm'));
}
