// Apart from `chapterDraft.svelte.ts`: the page (part of the start) takes these and nothing of the kit.

/**
 * The name a draft is kept under. The vault is part of it: the items of two vaults may have the same names, and what was
 * typed for one is never written into the other. `vault` is empty where the hub names none (one vault, the web variant).
 */
export function chapterDraftKey(vault: string, kind: string, owner: string, file: string): string {
  return `${vault}\n${kind}\n${owner}\n${file}`;
}

/** What the name of a draft says. */
export function chapterDraftPlace(key: string): { vault: string; kind: string; owner: string; file: string } {
  const [vault = '', kind = '', owner = '', file = ''] = key.split('\n');
  return { vault, kind, owner, file };
}
