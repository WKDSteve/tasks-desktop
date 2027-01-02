/** A GitHub with one repository out of a map of files (fake-github.mjs). */
export function fakeGithub(
  files: Record<string, string | Uint8Array>,
  options?: { token?: string; repo?: string },
): { calls: string[]; answer: (url: string, body: string | undefined, token: string | null | undefined) => { status: number; json: unknown } };
