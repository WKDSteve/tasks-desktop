// The engine of the page (tasks.nvim) as the kit's VM and worker take it (appkit-web/lua-vm, /lua-worker): where it is
// asked, what it reads of its environment, and where files of the page wait for it.

import type { EngineDoor } from 'appkit-web/lua-vm';
import type { EngineParts } from 'appkit-web/lua-client';
import type { EngineInit } from 'appkit-web/lua-worker';
import { UPLOAD_DIR } from './vault-files.ts';

export const ENGINE_DOOR: EngineDoor = { module: 'tasks_nvim.api', kind: 'tasks.error', plugin: 'tasks.nvim' };

/**
 * A page does not know the role of its machine. Left empty, the engine takes it for a private one and writes that into
 * a claim; a value it does not know says nothing. (`TASKS_VAULT` is not needed: the root goes with every call.)
 */
export const ENGINE_ENV: Readonly<Record<string, string>> = { NVIM_MACHINE_ROLE: 'browser' };

/** What `WorkerClient.init` takes, from the parts the page carries. */
export function engineInit({ wasm, bundle, shim }: Omit<EngineParts, 'worker'>): EngineInit {
  return { wasm, bundle, shim, door: ENGINE_DOOR, env: { ...ENGINE_ENV }, uploadDir: UPLOAD_DIR };
}
